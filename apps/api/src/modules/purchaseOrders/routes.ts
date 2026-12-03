import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db';
import { writeAudit } from '../../lib/audit';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/errors';
import { asyncHandler, documentNumber, paginationMeta, parsePagination, sendCreated, sendData } from '../../lib/http';
import { assertPlantAccess, assertSupplierAccess, requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();

const lineSchema = z.object({
  itemId: z.string().uuid(),
  orderedQty: z.coerce.number().positive().max(1_000_000),
  uom: z.string().min(1).max(20),
  unitPrice: z.coerce.number().nonnegative().max(10_000_000),
});

const createSchema = z.object({
  supplierId: z.string().uuid(),
  plantId: z.string().uuid().optional().nullable(),
  warehouseId: z.string().uuid().optional().nullable(),
  currency: z.string().length(3).default('USD'),
  expectedDate: z.string().date().optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
  idempotencyKey: z.string().min(8).max(100).optional(),
  lines: z.array(lineSchema).min(1).max(100),
});

const listQuery = z.object({
  q: z.string().max(100).optional(),
  status: z
    .enum(['DRAFT', 'SUBMITTED', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'])
    .optional(),
  supplierId: z.string().uuid().optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const user = req.authUser!;
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const supplierId = user.role === 'SUPPLIER' ? user.supplierId : (req.query.supplierId ?? null);
    const where = `WHERE ($1::text IS NULL OR po.po_number ILIKE $1 OR s.name ILIKE $1)
      AND ($2::text IS NULL OR po.status = $2)
      AND ($3::uuid IS NULL OR po.supplier_id = $3)`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT po.*, s.name AS supplier_name, u.full_name AS created_by_name,
                (SELECT COUNT(*)::int FROM purchase_order_lines l WHERE l.po_id = po.id) AS line_count
         FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id
         JOIN users u ON u.id = po.created_by
         ${where}
         ORDER BY po.created_at DESC LIMIT $4 OFFSET $5`,
        [q, status, supplierId, pageSize, offset],
      ),
      query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id ${where}`,
        [q, status, supplierId],
      ),
    ]);
    sendData(
      res,
      rows.rows.map(mapPo),
      paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize),
    );
  }),
);

router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const po = await fetchPo(req.params.id);
    if (!po) throw new NotFoundError('Purchase order');
    assertSupplierAccess(req.authUser!, String((po as Record<string, unknown>).supplier_id));
    const lines = await query(
      `SELECT l.*, i.sku, i.name AS item_name, i.uom AS item_uom
       FROM purchase_order_lines l JOIN items i ON i.id = l.item_id
       WHERE l.po_id = $1 ORDER BY i.name`,
      [req.params.id],
    );
    sendData(res, { ...mapPo(po), lines: lines.rows.map(mapPoLine) });
  }),
);

router.post(
  '/',
  requireRoles('PROCUREMENT_OFFICER'),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof createSchema>;
    const idempotencyKey =
      body.idempotencyKey ?? (req.header('idempotency-key') || undefined) ?? undefined;
    if (idempotencyKey) {
      const existing = await query('SELECT * FROM purchase_orders WHERE idempotency_key = $1', [
        idempotencyKey,
      ]);
      if (existing.rows[0]) {
        const existingPo = await fetchPo(String(existing.rows[0].id));
        sendData(res, mapPo(existingPo!), 200, { idempotentReplay: true });
        return;
      }
    }
    assertPlantAccess(req.authUser!, body.plantId);

    const supplier = await query<{ status: string }>('SELECT status FROM suppliers WHERE id = $1', [
      body.supplierId,
    ]);
    if (!supplier.rows[0]) throw new NotFoundError('Supplier');
    if (supplier.rows[0].status !== 'ACTIVE') throw new ConflictError('Supplier is not active');

    const itemIds = [...new Set(body.lines.map((line) => line.itemId))];
    if (itemIds.length !== body.lines.length) {
      throw new ValidationError('Duplicate item lines are not allowed. Merge quantities instead.');
    }
    const items = await query<{ id: string; status: string; uom: string }>(
      'SELECT id, status, uom FROM items WHERE id = ANY($1::uuid[])',
      [itemIds],
    );
    if (items.rows.length !== itemIds.length) throw new ValidationError('One or more items do not exist');
    if (items.rows.some((item) => item.status !== 'ACTIVE')) {
      throw new ConflictError('One or more items are inactive');
    }

    const total = body.lines.reduce((sum, line) => sum + line.orderedQty * line.unitPrice, 0);
    if (!Number.isFinite(total)) throw new ValidationError('Invalid order total');

    const created = await withTransaction(async (client) => {
      const poNumber = documentNumber('PO');
      const poResult = await client.query(
        `INSERT INTO purchase_orders
          (po_number, supplier_id, plant_id, warehouse_id, created_by, currency,
           total_amount, expected_date, notes, idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [
          poNumber,
          body.supplierId,
          body.plantId ?? req.authUser!.plantId ?? null,
          body.warehouseId ?? null,
          req.authUser!.id,
          body.currency.toUpperCase(),
          total.toFixed(2),
          body.expectedDate ?? null,
          body.notes ?? null,
          idempotencyKey ?? null,
        ],
      );
      const po = poResult.rows[0]!;
      for (const line of body.lines) {
        const lineTotal = line.orderedQty * line.unitPrice;
        await client.query(
          `INSERT INTO purchase_order_lines (po_id, item_id, ordered_qty, uom, unit_price, line_total)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [po.id, line.itemId, line.orderedQty, line.uom.toUpperCase(), line.unitPrice, lineTotal.toFixed(2)],
        );
      }
      return po;
    });

    await writeAudit({
      actorId: req.authUser!.id,
      action: 'PO_CREATED',
      entityType: 'PURCHASE_ORDER',
      entityId: String(created.id),
      after: created,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendCreated(res, mapPo(created));
  }),
);

router.post(
  '/:id/submit',
  requireRoles('PROCUREMENT_OFFICER'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const updated = await withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE', [
        req.params.id,
      ]);
      const po = current.rows[0];
      if (!po) throw new NotFoundError('Purchase order');
      if (po.status !== 'DRAFT') throw new ConflictError(`Cannot submit a ${po.status} purchase order`);
      const result = await client.query(
        `UPDATE purchase_orders SET status = 'SUBMITTED', submitted_at = now()
         WHERE id = $1 RETURNING *`,
        [req.params.id],
      );
      return result.rows[0]!;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'PO_SUBMITTED',
      entityType: 'PURCHASE_ORDER',
      entityId: req.params.id,
      after: { status: 'SUBMITTED' },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, mapPo(updated));
  }),
);

router.post(
  '/:id/approve',
  requireRoles('FINANCE_OFFICER', 'PROCUREMENT_OFFICER'),
  validate({ params: idParams, body: z.object({ note: z.string().max(500).optional() }).optional() }),
  asyncHandler(async (req, res) => {
    const user = req.authUser!;
    const updated = await withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE', [
        req.params.id,
      ]);
      const po = current.rows[0];
      if (!po) throw new NotFoundError('Purchase order');
      if (po.status !== 'SUBMITTED') throw new ConflictError(`Cannot approve a ${po.status} purchase order`);
      if (user.role !== 'ADMIN' && po.created_by === user.id) {
        throw new ForbiddenError('Separation of duties: the creator cannot approve their own purchase order');
      }
      const totalAmount = Number(po.total_amount);
      if (user.role !== 'ADMIN' && totalAmount > user.approvalLimit) {
        throw new ForbiddenError(
          `Order total ${totalAmount.toFixed(2)} exceeds your approval limit of ${user.approvalLimit.toFixed(2)}`,
        );
      }
      const result = await client.query(
        `UPDATE purchase_orders SET status = 'APPROVED', approved_by = $2, approved_at = now()
         WHERE id = $1 RETURNING *`,
        [req.params.id, user.id],
      );
      return result.rows[0]!;
    });
    await writeAudit({
      actorId: user.id,
      action: 'PO_APPROVED',
      entityType: 'PURCHASE_ORDER',
      entityId: req.params.id,
      after: { status: 'APPROVED', approvedBy: user.id },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    const detail = await fetchPo(req.params.id);
    sendData(res, mapPo(detail ?? updated));
  }),
);

router.post(
  '/:id/acknowledge',
  requireRoles('SUPPLIER'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const user = req.authUser!;
    const result = await withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE', [
        req.params.id,
      ]);
      const po = current.rows[0];
      if (!po) throw new NotFoundError('Purchase order');
      if (po.supplier_id !== user.supplierId) throw new ForbiddenError('This order belongs to another supplier');
      if (po.status !== 'APPROVED') throw new ConflictError('Only approved orders can be acknowledged');
      const updated = await client.query(
        `UPDATE purchase_orders SET acknowledged_at = now() WHERE id = $1 RETURNING *`,
        [req.params.id],
      );
      return updated.rows[0]!;
    });
    await writeAudit({
      actorId: user.id,
      action: 'PO_ACKNOWLEDGED',
      entityType: 'PURCHASE_ORDER',
      entityId: req.params.id,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, mapPo(result));
  }),
);

router.post(
  '/:id/cancel',
  requireRoles('PROCUREMENT_OFFICER', 'FINANCE_OFFICER'),
  validate({ params: idParams, body: z.object({ reason: z.string().min(3).max(500) }) }),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE', [
        req.params.id,
      ]);
      const po = current.rows[0];
      if (!po) throw new NotFoundError('Purchase order');
      if (!['DRAFT', 'SUBMITTED', 'APPROVED'].includes(String(po.status))) {
        throw new ConflictError(`Cannot cancel a ${po.status} purchase order`);
      }
      const receipt = await client.query(
        `SELECT 1 FROM goods_receipts WHERE po_id = $1 AND status = 'POSTED' LIMIT 1`,
        [req.params.id],
      );
      if (receipt.rows[0]) throw new ConflictError('A received purchase order cannot be cancelled');
      const updated = await client.query(
        `UPDATE purchase_orders SET status = 'CANCELLED', cancelled_at = now(), notes = COALESCE(notes, '') || E'\nCancelled: ' || $2
         WHERE id = $1 RETURNING *`,
        [req.params.id, String((req.body as { reason: string }).reason)],
      );
      return updated.rows[0]!;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'PO_CANCELLED',
      entityType: 'PURCHASE_ORDER',
      entityId: req.params.id,
      after: { status: 'CANCELLED' },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, mapPo(result));
  }),
);

async function fetchPo(id: string): Promise<Record<string, unknown> | undefined> {
  const result = await query(
    `SELECT po.*, s.name AS supplier_name, s.email AS supplier_email,
            u.full_name AS created_by_name, a.full_name AS approved_by_name
     FROM purchase_orders po
     JOIN suppliers s ON s.id = po.supplier_id
     JOIN users u ON u.id = po.created_by
     LEFT JOIN users a ON a.id = po.approved_by
     WHERE po.id = $1`,
    [id],
  );
  return result.rows[0];
}

function mapPo(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    poNumber: row.po_number,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    supplierEmail: row.supplier_email,
    plantId: row.plant_id,
    warehouseId: row.warehouse_id,
    status: row.status,
    currency: row.currency,
    totalAmount: Number(row.total_amount),
    expectedDate: row.expected_date,
    supplierReference: row.supplier_reference,
    notes: row.notes,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    approvedBy: row.approved_by,
    approvedByName: row.approved_by_name,
    submittedAt: row.submitted_at,
    approvedAt: row.approved_at,
    acknowledgedAt: row.acknowledged_at,
    cancelledAt: row.cancelled_at,
    lineCount: row.line_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPoLine(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    poId: row.po_id,
    itemId: row.item_id,
    sku: row.sku,
    itemName: row.item_name,
    itemUom: row.item_uom,
    orderedQty: Number(row.ordered_qty),
    receivedQty: Number(row.received_qty),
    uom: row.uom,
    unitPrice: Number(row.unit_price),
    lineTotal: Number(row.line_total),
  };
}

export default router;
