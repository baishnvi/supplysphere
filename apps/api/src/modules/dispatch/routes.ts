import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db';
import { writeAudit } from '../../lib/audit';
import { enqueueJob } from '../../lib/events';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { asyncHandler, documentNumber, paginationMeta, parsePagination, sendCreated, sendData } from '../../lib/http';
import { requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();

const createSchema = z.object({
  workOrderId: z.string().uuid().optional().nullable(),
  warehouseId: z.string().uuid(),
  customerName: z.string().min(2).max(200),
  customerReference: z.string().max(100).optional().nullable(),
  carrier: z.string().max(100).optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
  idempotencyKey: z.string().min(8).max(100).optional(),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        batchId: z.string().uuid(),
        quantity: z.coerce.number().positive().max(1_000_000),
      }),
    )
    .min(1)
    .max(100),
});

const idParams = z.object({ id: z.string().uuid() });

router.get(
  '/',
  validate({
    query: z.object({
      q: z.string().max(100).optional(),
      status: z.enum(['DRAFT', 'READY', 'SHIPPED', 'DELIVERED', 'CANCELLED']).optional(),
      page: z.coerce.number().optional(),
      pageSize: z.coerce.number().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const where = `WHERE ($1::text IS NULL OR d.dispatch_number ILIKE $1 OR d.customer_name ILIKE $1)
      AND ($2::text IS NULL OR d.status = $2)`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT d.*, w.name AS warehouse_name, u.full_name AS created_by_name,
                (SELECT COUNT(*)::int FROM dispatch_lines l WHERE l.dispatch_id = d.id) AS line_count
         FROM dispatches d JOIN warehouses w ON w.id = d.warehouse_id
         JOIN users u ON u.id = d.created_by
         ${where} ORDER BY d.created_at DESC LIMIT $3 OFFSET $4`,
        [q, status, pageSize, offset],
      ),
      query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM dispatches d ${where}`, [q, status]),
    ]);
    sendData(res, rows.rows.map(mapDispatch), paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize));
  }),
);

router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const dispatch = await fetchDispatch(req.params.id);
    if (!dispatch) throw new NotFoundError('Dispatch');
    sendData(res, dispatch);
  }),
);

router.post(
  '/',
  requireRoles('WAREHOUSE_OPERATOR', 'PRODUCTION_PLANNER'),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof createSchema>;
    const idempotencyKey = body.idempotencyKey ?? (req.header('idempotency-key') || undefined) ?? undefined;
    if (idempotencyKey) {
      const existing = await query<{ id: string }>('SELECT id FROM dispatches WHERE idempotency_key = $1', [
        idempotencyKey,
      ]);
      if (existing.rows[0]) {
        sendData(res, await fetchDispatch(existing.rows[0].id), 200, { idempotentReplay: true });
        return;
      }
    }
    if (new Set(body.lines.map((line) => line.batchId)).size !== body.lines.length) {
      throw new ValidationError('Duplicate batches in dispatch lines are not allowed');
    }
    const batches = await query<{ id: string; item_id: string; status: string }>(
      'SELECT id, item_id, status FROM batches WHERE id = ANY($1::uuid[])',
      [body.lines.map((line) => line.batchId)],
    );
    if (batches.rows.length !== body.lines.length) throw new ValidationError('One or more batches do not exist');
    const batchMap = new Map(batches.rows.map((batch) => [String(batch.id), batch]));
    for (const line of body.lines) {
      const batch = batchMap.get(line.batchId)!;
      if (batch.item_id !== line.itemId) throw new ValidationError('Batch does not belong to the selected item');
      if (batch.status !== 'RELEASED') {
        throw new ConflictError('Only quality-released batches can be dispatched');
      }
      const stock = await query<{ quantity: string }>(
        `SELECT COALESCE(SUM(quantity), 0) AS quantity FROM stock_ledger
         WHERE batch_id = $1 AND warehouse_id = $2`,
        [line.batchId, body.warehouseId],
      );
      if (Number(stock.rows[0]?.quantity ?? 0) < line.quantity) {
        throw new ConflictError('Dispatch quantity exceeds available batch stock in the selected warehouse');
      }
    }

    const created = await query(
      `INSERT INTO dispatches
        (dispatch_number, work_order_id, warehouse_id, customer_name, customer_reference,
         carrier, notes, created_by, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        documentNumber('DSP'),
        body.workOrderId ?? null,
        body.warehouseId,
        body.customerName,
        body.customerReference ?? null,
        body.carrier ?? null,
        body.notes ?? null,
        req.authUser!.id,
        idempotencyKey ?? null,
      ],
    );
    const dispatch = created.rows[0]!;
    await withTransaction(async (client) => {
      for (const line of body.lines) {
        await client.query(
          `INSERT INTO dispatch_lines (dispatch_id, item_id, batch_id, quantity) VALUES ($1,$2,$3,$4)`,
          [dispatch.id, line.itemId, line.batchId, line.quantity],
        );
      }
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'DISPATCH_CREATED',
      entityType: 'DISPATCH',
      entityId: String(dispatch.id),
      after: dispatch,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendCreated(res, await fetchDispatch(String(dispatch.id)));
  }),
);

router.post(
  '/:id/ready',
  requireRoles('WAREHOUSE_OPERATOR'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const updated = await query(
      `UPDATE dispatches SET status = 'READY' WHERE id = $1 AND status = 'DRAFT' RETURNING *`,
      [req.params.id],
    );
    if (!updated.rows[0]) throw new ConflictError('Dispatch is not in draft status');
    sendData(res, await fetchDispatch(req.params.id));
  }),
);

router.post(
  '/:id/ship',
  requireRoles('WAREHOUSE_OPERATOR'),
  validate({
    params: idParams,
    body: z
      .object({ carrier: z.string().max(100).optional(), trackingNumber: z.string().max(100).optional() })
      .optional(),
  }),
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as { carrier?: string; trackingNumber?: string };
    const result = await withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM dispatches WHERE id = $1 FOR UPDATE', [req.params.id]);
      const dispatch = current.rows[0];
      if (!dispatch) throw new NotFoundError('Dispatch');
      if (['SHIPPED', 'DELIVERED'].includes(String(dispatch.status))) {
        return { dispatch, alreadyShipped: true };
      }
      if (!['DRAFT', 'READY'].includes(String(dispatch.status))) {
        throw new ConflictError(`Cannot ship a ${dispatch.status} dispatch`);
      }
      const lines = await client.query(
        `SELECT dl.*, b.status AS batch_status, b.batch_number
         FROM dispatch_lines dl JOIN batches b ON b.id = dl.batch_id
         WHERE dl.dispatch_id = $1 ORDER BY dl.id`,
        [req.params.id],
      );
      for (const line of lines.rows) {
        if (line.batch_status !== 'RELEASED') {
          throw new ConflictError(`Batch ${line.batch_number} is not quality-released`);
        }
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `${line.item_id}:${dispatch.warehouse_id}`,
        ]);
        const stock = await client.query<{ quantity: string }>(
          `SELECT COALESCE(SUM(quantity), 0) AS quantity FROM stock_ledger
           WHERE batch_id = $1 AND warehouse_id = $2`,
          [line.batch_id, dispatch.warehouse_id],
        );
        if (Number(stock.rows[0]?.quantity ?? 0) < Number(line.quantity)) {
          throw new ConflictError(`Insufficient stock in batch ${line.batch_number}`);
        }
        await client.query(
          `INSERT INTO stock_ledger
            (item_id, warehouse_id, batch_id, transaction_type, quantity, unit_cost,
             reference_type, reference_id, reference_number, created_by, notes)
           VALUES ($1,$2,$3,'DISPATCH',$4,0,'DISPATCH',$5,$6,$7,$8)`,
          [
            line.item_id,
            dispatch.warehouse_id,
            line.batch_id,
            -Number(line.quantity),
            dispatch.id,
            dispatch.dispatch_number,
            req.authUser!.id,
            `Dispatch to ${dispatch.customer_name}`,
          ],
        );
      }
      const trackingNumber =
        body.trackingNumber ?? `TRK-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      const updated = await client.query(
        `UPDATE dispatches
         SET status = 'SHIPPED', shipped_at = now(), carrier = COALESCE($2, carrier),
             tracking_number = $3
         WHERE id = $1 RETURNING *`,
        [req.params.id, body.carrier ?? dispatch.carrier ?? 'SupplySphere Sandbox Freight', trackingNumber],
      );
      return { dispatch: updated.rows[0]!, alreadyShipped: false };
    });

    if (!result.alreadyShipped) {
      await writeAudit({
        actorId: req.authUser!.id,
        action: 'DISPATCH_SHIPPED',
        entityType: 'DISPATCH',
        entityId: req.params.id,
        after: { status: 'SHIPPED', trackingNumber: result.dispatch.tracking_number },
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      await enqueueJob('sync-shipping-provider', {
        dispatchId: req.params.id,
        trackingNumber: result.dispatch.tracking_number,
      });
    }
    sendData(res, await fetchDispatch(req.params.id), 200, { alreadyShipped: result.alreadyShipped });
  }),
);

router.post(
  '/:id/delivered',
  requireRoles('WAREHOUSE_OPERATOR'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await query(
      `UPDATE dispatches SET status = 'DELIVERED', delivered_at = now()
       WHERE id = $1 AND status = 'SHIPPED' RETURNING *`,
      [req.params.id],
    );
    if (!result.rows[0]) throw new ConflictError('Only a shipped dispatch can be marked delivered');
    sendData(res, await fetchDispatch(req.params.id));
  }),
);

router.post(
  '/:id/cancel',
  requireRoles('WAREHOUSE_OPERATOR'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await query(
      `UPDATE dispatches SET status = 'CANCELLED' WHERE id = $1 AND status IN ('DRAFT','READY') RETURNING *`,
      [req.params.id],
    );
    if (!result.rows[0]) throw new ConflictError('Only draft or ready dispatches can be cancelled');
    sendData(res, await fetchDispatch(req.params.id));
  }),
);

async function fetchDispatch(id: string): Promise<Record<string, unknown> | null> {
  const result = await query(
    `SELECT d.*, w.name AS warehouse_name, u.full_name AS created_by_name, wo.wo_number
     FROM dispatches d JOIN warehouses w ON w.id = d.warehouse_id
     JOIN users u ON u.id = d.created_by
     LEFT JOIN work_orders wo ON wo.id = d.work_order_id
     WHERE d.id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  const lines = await query(
    `SELECT dl.*, i.sku, i.name AS item_name, i.uom, b.batch_number, b.status AS batch_status
     FROM dispatch_lines dl JOIN items i ON i.id = dl.item_id
     JOIN batches b ON b.id = dl.batch_id
     WHERE dl.dispatch_id = $1 ORDER BY i.name`,
    [id],
  );
  return {
    ...mapDispatch(row),
    woNumber: row.wo_number,
    lines: lines.rows.map((line) => ({
      id: line.id,
      itemId: line.item_id,
      sku: line.sku,
      itemName: line.item_name,
      uom: line.uom,
      batchId: line.batch_id,
      batchNumber: line.batch_number,
      batchStatus: line.batch_status,
      quantity: Number(line.quantity),
    })),
  };
}

function mapDispatch(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    dispatchNumber: row.dispatch_number,
    workOrderId: row.work_order_id,
    warehouseId: row.warehouse_id,
    warehouseName: row.warehouse_name,
    customerName: row.customer_name,
    customerReference: row.customer_reference,
    status: row.status,
    carrier: row.carrier,
    trackingNumber: row.tracking_number,
    shippedAt: row.shipped_at,
    deliveredAt: row.delivered_at,
    notes: row.notes,
    createdByName: row.created_by_name,
    lineCount: row.line_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export default router;
