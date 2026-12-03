import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db';
import { writeAudit } from '../../lib/audit';
import { enqueueJob } from '../../lib/events';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/errors';
import { asyncHandler, documentNumber, paginationMeta, parsePagination, sendCreated, sendData } from '../../lib/http';
import { assertPlantAccess, assertWarehouseAccess, requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { computeRequirements, getActiveBom } from '../boms/service';
import {
  completeWorkOrder,
  getWorkOrderDetail,
  issueWorkOrderMaterials,
  releaseWorkOrder,
} from './service';

const router = Router();

const createSchema = z.object({
  itemId: z.string().uuid(),
  bomId: z.string().uuid().optional().nullable(),
  plantId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  plannedQty: z.coerce.number().positive().max(1_000_000),
  scheduledStart: z.string().datetime({ offset: true }).optional().nullable(),
  scheduledEnd: z.string().datetime({ offset: true }).optional().nullable(),
});

const idParams = z.object({ id: z.string().uuid() });

router.get(
  '/',
  validate({
    query: z.object({
      q: z.string().max(100).optional(),
      status: z.enum(['DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED']).optional(),
      itemId: z.string().uuid().optional(),
      page: z.coerce.number().optional(),
      pageSize: z.coerce.number().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const itemId = typeof req.query.itemId === 'string' ? req.query.itemId : null;
    const where = `WHERE ($1::text IS NULL OR wo.wo_number ILIKE $1 OR i.name ILIKE $1 OR i.sku ILIKE $1)
      AND ($2::text IS NULL OR wo.status = $2) AND ($3::uuid IS NULL OR wo.item_id = $3)`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT wo.*, i.sku, i.name AS item_name, i.uom, w.name AS warehouse_name,
                p.name AS plant_name, u.full_name AS created_by_name
         FROM work_orders wo
         JOIN items i ON i.id = wo.item_id
         JOIN warehouses w ON w.id = wo.warehouse_id
         JOIN plants p ON p.id = wo.plant_id
         JOIN users u ON u.id = wo.created_by
         ${where}
         ORDER BY wo.created_at DESC LIMIT $4 OFFSET $5`,
        [q, status, itemId, pageSize, offset],
      ),
      query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM work_orders wo JOIN items i ON i.id = wo.item_id ${where}`,
        [q, status, itemId],
      ),
    ]);
    sendData(
      res,
      rows.rows.map((row) => ({
        id: row.id,
        woNumber: row.wo_number,
        itemId: row.item_id,
        sku: row.sku,
        itemName: row.item_name,
        uom: row.uom,
        plantName: row.plant_name,
        warehouseName: row.warehouse_name,
        plannedQty: Number(row.planned_qty),
        producedQty: Number(row.produced_qty),
        status: row.status,
        scheduledStart: row.scheduled_start,
        scheduledEnd: row.scheduled_end,
        createdByName: row.created_by_name,
        createdAt: row.created_at,
      })),
      paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize),
    );
  }),
);

router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const detail = await getWorkOrderDetail(req.params.id);
    if (!detail) throw new NotFoundError('Work order');
    sendData(res, detail);
  }),
);

router.get(
  '/:id/requirements',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await query<{
      id: string;
      item_id: string;
      warehouse_id: string;
      planned_qty: string;
      status: string;
      bom_id: string | null;
    }>('SELECT id, item_id, warehouse_id, planned_qty, status, bom_id FROM work_orders WHERE id = $1', [
      req.params.id,
    ]);
    const wo = result.rows[0];
    if (!wo) throw new NotFoundError('Work order');
    const requirements = await withTransaction(async (client) => {
      const bom = await getActiveBom(client, wo.item_id);
      return computeRequirements(client, bom, Number(wo.planned_qty));
    });
    const availability = await query(
      `SELECT item_id, COALESCE(on_hand,0) AS on_hand, COALESCE(available,0) AS available
       FROM v_stock_available WHERE warehouse_id = $1 AND item_id = ANY($2::uuid[])`,
      [wo.warehouse_id, requirements.map((requirement) => requirement.itemId)],
    );
    const availabilityByItem = new Map(availability.rows.map((row) => [String(row.item_id), row]));
    sendData(res, {
      workOrderId: wo.id,
      status: wo.status,
      requirements: requirements.map((requirement) => {
        const stock = availabilityByItem.get(requirement.itemId);
        const available = Number(stock?.available ?? 0);
        return {
          ...requirement,
          available,
          shortage: Math.max(0, requirement.requiredQty - available),
          canFulfil: available >= requirement.requiredQty,
        };
      }),
    });
  }),
);

router.post(
  '/',
  requireRoles('PRODUCTION_PLANNER'),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof createSchema>;
    assertPlantAccess(req.authUser!, body.plantId);
    assertWarehouseAccess(req.authUser!, body.warehouseId);
    const item = await query<{ item_type: string; status: string; uom: string }>(
      'SELECT item_type, status, uom FROM items WHERE id = $1',
      [body.itemId],
    );
    if (!item.rows[0]) throw new NotFoundError('Finished item');
    if (item.rows[0].status !== 'ACTIVE') throw new ConflictError('Item is inactive');
    if (item.rows[0].item_type !== 'FINISHED_GOOD') {
      throw new ValidationError('Work orders can only produce FINISHED_GOOD items');
    }
    const warehouse = await query('SELECT id, plant_id FROM warehouses WHERE id = $1', [body.warehouseId]);
    if (!warehouse.rows[0]) throw new NotFoundError('Warehouse');
    if (String(warehouse.rows[0].plant_id) !== body.plantId) {
      throw new ValidationError('Warehouse does not belong to the selected plant');
    }
    if (body.bomId) {
      const bom = await query('SELECT id, item_id, status FROM boms WHERE id = $1', [body.bomId]);
      if (!bom.rows[0]) throw new NotFoundError('BOM');
      if (bom.rows[0].item_id !== body.itemId) throw new ValidationError('BOM does not match the finished item');
      if (bom.rows[0].status !== 'ACTIVE') throw new ConflictError('Only an active BOM can be used');
    }
    const created = await withTransaction(async (client) => {
      let bomId = body.bomId ?? null;
      if (!bomId) {
        const bom = await getActiveBom(client, body.itemId);
        bomId = bom.id;
      }
      const result = await client.query(
        `INSERT INTO work_orders
          (wo_number, item_id, bom_id, plant_id, warehouse_id, planned_qty,
           scheduled_start, scheduled_end, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [
          documentNumber('WO'),
          body.itemId,
          bomId,
          body.plantId,
          body.warehouseId,
          body.plannedQty,
          body.scheduledStart ?? null,
          body.scheduledEnd ?? null,
          req.authUser!.id,
        ],
      );
      const wo = result.rows[0]!;
      await client.query(
        `INSERT INTO work_order_events (work_order_id, status, note, actor_id)
         VALUES ($1, 'DRAFT', 'Work order created', $2)`,
        [wo.id, req.authUser!.id],
      );
      return wo;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'WORK_ORDER_CREATED',
      entityType: 'WORK_ORDER',
      entityId: String(created.id),
      after: created,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendCreated(res, await getWorkOrderDetail(String(created.id)));
  }),
);

router.post(
  '/:id/release',
  requireRoles('PRODUCTION_PLANNER'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await withTransaction((client) =>
      releaseWorkOrder(client, req.params.id, req.authUser!.id),
    );
    if (!result.alreadyReleased) {
      await writeAudit({
        actorId: req.authUser!.id,
        action: 'WORK_ORDER_RELEASED',
        entityType: 'WORK_ORDER',
        entityId: req.params.id,
        after: { status: 'RELEASED', componentCount: result.requirements.length },
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      await enqueueJob('notify-material-reservation', {
        workOrderId: req.params.id,
        requirements: result.requirements.map((r) => ({ sku: r.sku, qty: r.requiredQty })),
      });
    }
    sendData(res, await getWorkOrderDetail(req.params.id), 200, {
      alreadyReleased: result.alreadyReleased,
    });
  }),
);

router.post(
  '/:id/issue-materials',
  requireRoles('PRODUCTION_PLANNER', 'WAREHOUSE_OPERATOR'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await withTransaction((client) =>
      issueWorkOrderMaterials(client, req.params.id, req.authUser!.id),
    );
    if (!result.alreadyIssued) {
      await writeAudit({
        actorId: req.authUser!.id,
        action: 'WORK_ORDER_MATERIALS_ISSUED',
        entityType: 'WORK_ORDER',
        entityId: req.params.id,
        after: { issueCount: result.issues.length },
        requestId: req.requestId,
        ipAddress: req.ip,
      });
    }
    sendData(res, await getWorkOrderDetail(req.params.id), 200, {
      alreadyIssued: result.alreadyIssued,
    });
  }),
);

router.post(
  '/:id/start',
  requireRoles('PRODUCTION_PLANNER'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const updated = await withTransaction(async (client) => {
      const result = await client.query('SELECT * FROM work_orders WHERE id = $1 FOR UPDATE', [req.params.id]);
      const wo = result.rows[0];
      if (!wo) throw new NotFoundError('Work order');
      if (wo.status === 'IN_PROGRESS') return wo;
      if (wo.status !== 'RELEASED') throw new ConflictError(`Cannot start a ${wo.status} work order`);
      const changed = await client.query(
        `UPDATE work_orders SET status = 'IN_PROGRESS', started_at = now() WHERE id = $1 RETURNING *`,
        [req.params.id],
      );
      await client.query(
        `INSERT INTO work_order_events (work_order_id, status, note, actor_id)
         VALUES ($1, 'IN_PROGRESS', 'Production started', $2)`,
        [req.params.id, req.authUser!.id],
      );
      return changed.rows[0]!;
    });
    sendData(res, await getWorkOrderDetail(String(updated.id)));
  }),
);

router.post(
  '/:id/complete',
  requireRoles('PRODUCTION_PLANNER'),
  validate({
    params: idParams,
    body: z.object({ producedQty: z.coerce.number().positive().optional() }),
  }),
  asyncHandler(async (req, res) => {
    const woResult = await query<{ planned_qty: string }>('SELECT planned_qty FROM work_orders WHERE id = $1', [
      req.params.id,
    ]);
    if (!woResult.rows[0]) throw new NotFoundError('Work order');
    const producedQty =
      (req.body as { producedQty?: number }).producedQty ?? Number(woResult.rows[0].planned_qty);
    const result = await withTransaction((client) =>
      completeWorkOrder(client, req.params.id, producedQty, req.authUser!.id),
    );
    if (!result.alreadyCompleted) {
      await writeAudit({
        actorId: req.authUser!.id,
        action: 'WORK_ORDER_COMPLETED',
        entityType: 'WORK_ORDER',
        entityId: req.params.id,
        after: { producedQty, productionBatchId: result.productionBatchId },
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      await enqueueJob('notify-quality-hold', {
        workOrderId: req.params.id,
        productionBatchId: result.productionBatchId,
      });
    }
    sendData(res, await getWorkOrderDetail(req.params.id), 200, {
      alreadyCompleted: result.alreadyCompleted,
    });
  }),
);

router.post(
  '/:id/hold',
  requireRoles('PRODUCTION_PLANNER', 'QUALITY_INSPECTOR'),
  validate({ params: idParams, body: z.object({ reason: z.string().min(3).max(500) }) }),
  asyncHandler(async (req, res) => {
    const updated = await withTransaction(async (client) => {
      const result = await client.query('SELECT * FROM work_orders WHERE id = $1 FOR UPDATE', [req.params.id]);
      const wo = result.rows[0];
      if (!wo) throw new NotFoundError('Work order');
      if (!['RELEASED', 'IN_PROGRESS'].includes(String(wo.status))) {
        throw new ConflictError(`Cannot place a ${wo.status} work order on hold`);
      }
      const changed = await client.query(
        `UPDATE work_orders SET status = 'ON_HOLD', hold_reason = $2 WHERE id = $1 RETURNING *`,
        [req.params.id, (req.body as { reason: string }).reason],
      );
      await client.query(
        `INSERT INTO work_order_events (work_order_id, status, note, actor_id)
         VALUES ($1, 'ON_HOLD', $2, $3)`,
        [req.params.id, (req.body as { reason: string }).reason, req.authUser!.id],
      );
      return changed.rows[0]!;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'WORK_ORDER_HELD',
      entityType: 'WORK_ORDER',
      entityId: req.params.id,
      after: { status: 'ON_HOLD', reason: (req.body as { reason: string }).reason },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, await getWorkOrderDetail(String(updated.id)));
  }),
);

router.post(
  '/:id/resume',
  requireRoles('PRODUCTION_PLANNER'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const updated = await withTransaction(async (client) => {
      const result = await client.query('SELECT * FROM work_orders WHERE id = $1 FOR UPDATE', [req.params.id]);
      const wo = result.rows[0];
      if (!wo) throw new NotFoundError('Work order');
      if (wo.status !== 'ON_HOLD') throw new ConflictError(`Cannot resume a ${wo.status} work order`);
      const changed = await client.query(
        `UPDATE work_orders SET status = 'IN_PROGRESS', hold_reason = NULL WHERE id = $1 RETURNING *`,
        [req.params.id],
      );
      await client.query(
        `INSERT INTO work_order_events (work_order_id, status, note, actor_id)
         VALUES ($1, 'IN_PROGRESS', 'Production resumed', $2)`,
        [req.params.id, req.authUser!.id],
      );
      return changed.rows[0]!;
    });
    sendData(res, await getWorkOrderDetail(String(updated.id)));
  }),
);

router.post(
  '/:id/cancel',
  requireRoles('PRODUCTION_PLANNER'),
  validate({ params: idParams, body: z.object({ reason: z.string().min(3).max(500) }) }),
  asyncHandler(async (req, res) => {
    await withTransaction(async (client) => {
      const result = await client.query('SELECT * FROM work_orders WHERE id = $1 FOR UPDATE', [req.params.id]);
      const wo = result.rows[0];
      if (!wo) throw new NotFoundError('Work order');
      if (wo.status === 'COMPLETED') throw new ConflictError('A completed work order cannot be cancelled');
      const issues = await client.query('SELECT 1 FROM work_order_material_issues WHERE work_order_id = $1 LIMIT 1', [
        req.params.id,
      ]);
      if (issues.rows[0]) {
        throw new ConflictError('Materials have already been issued; complete or investigate instead of cancelling');
      }
      await client.query(
        `UPDATE stock_reservations SET status = 'RELEASED'
         WHERE work_order_id = $1 AND status = 'ACTIVE'`,
        [req.params.id],
      );
      await client.query(
        `UPDATE work_orders SET status = 'CANCELLED', hold_reason = $2 WHERE id = $1`,
        [req.params.id, (req.body as { reason: string }).reason],
      );
      await client.query(
        `INSERT INTO work_order_events (work_order_id, status, note, actor_id)
         VALUES ($1, 'CANCELLED', $2, $3)`,
        [req.params.id, (req.body as { reason: string }).reason, req.authUser!.id],
      );
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'WORK_ORDER_CANCELLED',
      entityType: 'WORK_ORDER',
      entityId: req.params.id,
      after: { status: 'CANCELLED' },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, await getWorkOrderDetail(req.params.id));
  }),
);

export default router;
