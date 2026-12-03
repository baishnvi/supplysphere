import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db';
import { writeAudit } from '../../lib/audit';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/errors';
import { asyncHandler, documentNumber, paginationMeta, parsePagination, sendCreated, sendData } from '../../lib/http';
import { requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();

const pageQuery = z.object({
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

router.get(
  '/balances',
  validate({
    query: pageQuery.extend({
      q: z.string().max(100).optional(),
      warehouseId: z.string().uuid().optional(),
      lowStock: z.enum(['true', 'false']).optional(),
      itemType: z.enum(['RAW_MATERIAL', 'COMPONENT', 'FINISHED_GOOD', 'CONSUMABLE']).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query, 200);
    const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : null;
    const warehouseId = typeof req.query.warehouseId === 'string' ? req.query.warehouseId : null;
    const lowStock = req.query.lowStock === 'true';
    const itemType = typeof req.query.itemType === 'string' ? req.query.itemType : null;
    const where = `WHERE i.status = 'ACTIVE'
      AND ($1::text IS NULL OR i.name ILIKE $1 OR i.sku ILIKE $1 OR i.barcode ILIKE $1)
      AND ($2::uuid IS NULL OR w.id = $2)
      AND ($3::text IS NULL OR i.item_type = $3)
      AND ($4::boolean = false OR COALESCE(v.available, 0) < i.reorder_point)`;
    const base = `FROM items i
      CROSS JOIN warehouses w
      LEFT JOIN v_stock_available v ON v.item_id = i.id AND v.warehouse_id = w.id
      ${where}`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT i.id AS item_id, i.sku, i.name, i.item_type, i.uom, i.category,
                i.reorder_point, i.safety_stock, i.standard_cost,
                w.id AS warehouse_id, w.name AS warehouse_name, w.code AS warehouse_code,
                COALESCE(v.on_hand, 0) AS on_hand,
                COALESCE(v.held_qty, 0) AS held_qty,
                COALESCE(v.reserved_qty, 0) AS reserved_qty,
                COALESCE(v.available, 0) AS available
         ${base}
         ORDER BY i.name, w.name LIMIT $5 OFFSET $6`,
        [q, warehouseId, itemType, lowStock, pageSize, offset],
      ),
      query<{ count: string }>(`SELECT COUNT(*)::text AS count ${base}`, [q, warehouseId, itemType, lowStock]),
    ]);
    sendData(
      res,
      rows.rows.map((row) => ({
        itemId: row.item_id,
        sku: row.sku,
        name: row.name,
        itemType: row.item_type,
        uom: row.uom,
        category: row.category,
        reorderPoint: Number(row.reorder_point),
        safetyStock: Number(row.safety_stock),
        standardCost: Number(row.standard_cost),
        warehouseId: row.warehouse_id,
        warehouseName: row.warehouse_name,
        warehouseCode: row.warehouse_code,
        onHand: Number(row.on_hand),
        heldQty: Number(row.held_qty),
        reservedQty: Number(row.reserved_qty),
        available: Number(row.available),
        belowReorder: Number(row.available) < Number(row.reorder_point),
      })),
      paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize),
    );
  }),
);

router.get(
  '/ledger',
  validate({
    query: pageQuery.extend({
      itemId: z.string().uuid().optional(),
      warehouseId: z.string().uuid().optional(),
      batchId: z.string().uuid().optional(),
      transactionType: z
        .enum(['PURCHASE_RECEIPT', 'PRODUCTION_ISSUE', 'PRODUCTION_OUTPUT', 'ADJUSTMENT', 'DISPATCH', 'RETURN'])
        .optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query, 200);
    const itemId = typeof req.query.itemId === 'string' ? req.query.itemId : null;
    const warehouseId = typeof req.query.warehouseId === 'string' ? req.query.warehouseId : null;
    const batchId = typeof req.query.batchId === 'string' ? req.query.batchId : null;
    const type = typeof req.query.transactionType === 'string' ? req.query.transactionType : null;
    const where = `WHERE ($1::uuid IS NULL OR sl.item_id = $1)
      AND ($2::uuid IS NULL OR sl.warehouse_id = $2)
      AND ($3::uuid IS NULL OR sl.batch_id = $3)
      AND ($4::text IS NULL OR sl.transaction_type = $4)`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT sl.*, i.sku, i.name AS item_name, i.uom,
                w.name AS warehouse_name, b.batch_number, u.full_name AS actor_name
         FROM stock_ledger sl
         JOIN items i ON i.id = sl.item_id
         JOIN warehouses w ON w.id = sl.warehouse_id
         LEFT JOIN batches b ON b.id = sl.batch_id
         LEFT JOIN users u ON u.id = sl.created_by
         ${where}
         ORDER BY sl.created_at DESC LIMIT $5 OFFSET $6`,
        [itemId, warehouseId, batchId, type, pageSize, offset],
      ),
      query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM stock_ledger sl ${where}`, [
        itemId,
        warehouseId,
        batchId,
        type,
      ]),
    ]);
    sendData(
      res,
      rows.rows.map((row) => ({
        id: row.id,
        itemId: row.item_id,
        sku: row.sku,
        itemName: row.item_name,
        uom: row.uom,
        warehouseId: row.warehouse_id,
        warehouseName: row.warehouse_name,
        batchId: row.batch_id,
        batchNumber: row.batch_number,
        transactionType: row.transaction_type,
        quantity: Number(row.quantity),
        unitCost: Number(row.unit_cost),
        referenceType: row.reference_type,
        referenceId: row.reference_id,
        referenceNumber: row.reference_number,
        notes: row.notes,
        actorName: row.actor_name,
        createdAt: row.created_at,
      })),
      paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize),
    );
  }),
);

router.get(
  '/batches',
  validate({
    query: pageQuery.extend({
      q: z.string().max(100).optional(),
      status: z.enum(['AVAILABLE', 'QUALITY_HOLD', 'RELEASED', 'CONSUMED', 'REJECTED']).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const where = `WHERE ($1::text IS NULL OR b.batch_number ILIKE $1 OR i.name ILIKE $1 OR i.sku ILIKE $1)
      AND ($2::text IS NULL OR b.status = $2)`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT b.*, i.sku, i.name AS item_name, i.uom, s.name AS supplier_name,
                COALESCE(SUM(sl.quantity), 0) AS quantity_on_hand
         FROM batches b
         JOIN items i ON i.id = b.item_id
         LEFT JOIN suppliers s ON s.id = b.supplier_id
         LEFT JOIN stock_ledger sl ON sl.batch_id = b.id
         ${where}
         GROUP BY b.id, i.sku, i.name, i.uom, s.name
         ORDER BY b.created_at DESC LIMIT $3 OFFSET $4`,
        [q, status, pageSize, offset],
      ),
      query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM batches b JOIN items i ON i.id = b.item_id ${where}`,
        [q, status],
      ),
    ]);
    sendData(
      res,
      rows.rows.map((row) => ({
        id: row.id,
        batchNumber: row.batch_number,
        itemId: row.item_id,
        sku: row.sku,
        itemName: row.item_name,
        uom: row.uom,
        supplierId: row.supplier_id,
        supplierName: row.supplier_name,
        manufactureDate: row.manufacture_date,
        expiryDate: row.expiry_date,
        status: row.status,
        sourceType: row.source_type,
        sourceId: row.source_id,
        quantityOnHand: Number(row.quantity_on_hand),
        createdAt: row.created_at,
      })),
      paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize),
    );
  }),
);

router.get(
  '/traceability/:batchId',
  validate({ params: z.object({ batchId: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const batchResult = await query(
      `SELECT b.*, i.sku, i.name AS item_name, i.uom, s.name AS supplier_name,
              COALESCE((SELECT SUM(sl.quantity) FROM stock_ledger sl WHERE sl.batch_id = b.id), 0) AS quantity_on_hand
       FROM batches b JOIN items i ON i.id = b.item_id
       LEFT JOIN suppliers s ON s.id = b.supplier_id
       WHERE b.id = $1`,
      [req.params.batchId],
    );
    const batch = batchResult.rows[0];
    if (!batch) throw new NotFoundError('Batch');
    const [ledger, receipt, consumedIn, dispatches] = await Promise.all([
      query(
        `SELECT sl.*, w.name AS warehouse_name, u.full_name AS actor_name
         FROM stock_ledger sl JOIN warehouses w ON w.id = sl.warehouse_id
         LEFT JOIN users u ON u.id = sl.created_by
         WHERE sl.batch_id = $1 ORDER BY sl.created_at`,
        [req.params.batchId],
      ),
      query(
        `SELECT grl.*, gr.receipt_number, gr.status, gr.received_at, po.po_number
         FROM goods_receipt_lines grl
         JOIN goods_receipts gr ON gr.id = grl.receipt_id
         JOIN purchase_orders po ON po.id = gr.po_id
         WHERE grl.batch_number = $1 LIMIT 1`,
        [batch.batch_number],
      ),
      query(
        `SELECT pbm.quantity, pb.batch_number AS production_batch_number, pb.work_order_id,
                wo.wo_number, pb.status, pb.production_date
         FROM production_batch_materials pbm
         JOIN production_batches pb ON pb.id = pbm.production_batch_id
         JOIN work_orders wo ON wo.id = pb.work_order_id
         WHERE pbm.batch_id = $1`,
        [req.params.batchId],
      ),
      query(
        `SELECT dl.quantity, d.dispatch_number, d.customer_name, d.status, d.shipped_at,
                d.carrier, d.tracking_number
         FROM dispatch_lines dl JOIN dispatches d ON d.id = dl.dispatch_id
         WHERE dl.batch_id = $1`,
        [req.params.batchId],
      ),
    ]);
    sendData(res, {
      batch: {
        id: batch.id,
        batchNumber: batch.batch_number,
        itemId: batch.item_id,
        sku: batch.sku,
        itemName: batch.item_name,
        uom: batch.uom,
        status: batch.status,
        supplierName: batch.supplier_name,
        manufactureDate: batch.manufacture_date,
        expiryDate: batch.expiry_date,
        quantityOnHand: Number(batch.quantity_on_hand),
        createdAt: batch.created_at,
      },
      goodsReceipt: receipt.rows[0] ?? null,
      ledger: ledger.rows.map((row) => ({
        id: row.id,
        transactionType: row.transaction_type,
        quantity: Number(row.quantity),
        warehouseName: row.warehouse_name,
        referenceNumber: row.reference_number,
        actorName: row.actor_name,
        createdAt: row.created_at,
      })),
      consumedIn: consumedIn.rows.map((row) => ({
        quantity: Number(row.quantity),
        productionBatchNumber: row.production_batch_number,
        workOrderId: row.work_order_id,
        woNumber: row.wo_number,
        status: row.status,
        productionDate: row.production_date,
      })),
      dispatchedIn: dispatches.rows.map((row) => ({
        quantity: Number(row.quantity),
        dispatchNumber: row.dispatch_number,
        customerName: row.customer_name,
        status: row.status,
        shippedAt: row.shipped_at,
        carrier: row.carrier,
        trackingNumber: row.tracking_number,
      })),
    });
  }),
);

router.get(
  '/adjustments',
  validate({ query: pageQuery.extend({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional() }) }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query);
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const where = `WHERE ($1::text IS NULL OR a.status = $1)`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT a.*, i.sku, i.name AS item_name, i.uom, w.name AS warehouse_name,
                requester.full_name AS requested_by_name, approver.full_name AS approved_by_name,
                b.batch_number
         FROM stock_adjustments a
         JOIN items i ON i.id = a.item_id
         JOIN warehouses w ON w.id = a.warehouse_id
         JOIN users requester ON requester.id = a.requested_by
         LEFT JOIN users approver ON approver.id = a.approved_by
         LEFT JOIN batches b ON b.id = a.batch_id
         ${where}
         ORDER BY a.created_at DESC LIMIT $2 OFFSET $3`,
        [status, pageSize, offset],
      ),
      query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM stock_adjustments a ${where}`, [status]),
    ]);
    sendData(
      res,
      rows.rows.map(mapAdjustment),
      paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize),
    );
  }),
);

router.post(
  '/adjustments',
  requireRoles('WAREHOUSE_OPERATOR', 'PRODUCTION_PLANNER'),
  validate({
    body: z.object({
      itemId: z.string().uuid(),
      warehouseId: z.string().uuid(),
      binId: z.string().uuid().optional().nullable(),
      batchId: z.string().uuid().optional().nullable(),
      quantityDelta: z.coerce.number().refine((value) => value !== 0, 'Quantity delta cannot be zero'),
      reason: z.string().min(5).max(500),
    }),
  }),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      itemId: string;
      warehouseId: string;
      binId?: string | null;
      batchId?: string | null;
      quantityDelta: number;
      reason: string;
    };
    const item = await query<{ is_batch_tracked: boolean }>(
      'SELECT is_batch_tracked FROM items WHERE id = $1',
      [body.itemId],
    );
    if (!item.rows[0]) throw new NotFoundError('Item');
    if (item.rows[0].is_batch_tracked && body.quantityDelta < 0 && !body.batchId) {
      throw new ValidationError('A batch must be specified for a negative adjustment to a batch-tracked item');
    }
    const result = await query(
      `INSERT INTO stock_adjustments
        (adjustment_number, item_id, warehouse_id, bin_id, batch_id, quantity_delta, reason, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        documentNumber('ADJ'),
        body.itemId,
        body.warehouseId,
        body.binId ?? null,
        body.batchId ?? null,
        body.quantityDelta,
        body.reason,
        req.authUser!.id,
      ],
    );
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'STOCK_ADJUSTMENT_REQUESTED',
      entityType: 'STOCK_ADJUSTMENT',
      entityId: String(result.rows[0]!.id),
      after: result.rows[0],
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendCreated(res, mapAdjustment(result.rows[0]!));
  }),
);

router.post(
  '/adjustments/:id/approve',
  requireRoles('FINANCE_OFFICER'),
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const updated = await withTransaction(async (client) => {
      const result = await client.query('SELECT * FROM stock_adjustments WHERE id = $1 FOR UPDATE', [
        req.params.id,
      ]);
      const adjustment = result.rows[0];
      if (!adjustment) throw new NotFoundError('Stock adjustment');
      if (adjustment.status !== 'PENDING') throw new ConflictError(`Adjustment is already ${adjustment.status}`);
      if (adjustment.requested_by === req.authUser!.id) {
        throw new ForbiddenError('Separation of duties: the requester cannot approve their own adjustment');
      }
      const item = await client.query<{ is_batch_tracked: boolean; sku: string }>(
        'SELECT is_batch_tracked, sku FROM items WHERE id = $1',
        [adjustment.item_id],
      );
      let batchId = adjustment.batch_id as string | null;
      if (!batchId && item.rows[0]?.is_batch_tracked) {
        if (Number(adjustment.quantity_delta) < 0) {
          throw new ValidationError('Cannot apply a negative adjustment without a batch');
        }
        const batch = await client.query(
          `INSERT INTO batches (batch_number, item_id, status, source_type, source_id)
           VALUES ($1,$2,'AVAILABLE','ADJUSTMENT',$3) RETURNING id`,
          [documentNumber('ADJ-B'), adjustment.item_id, adjustment.id],
        );
        batchId = String(batch.rows[0]!.id);
      }
      await client.query(
        `INSERT INTO stock_ledger
          (item_id, warehouse_id, bin_id, batch_id, transaction_type, quantity, unit_cost,
           reference_type, reference_id, reference_number, created_by, notes)
         VALUES ($1,$2,$3,$4,'ADJUSTMENT',$5,0,'STOCK_ADJUSTMENT',$6,$7,$8,$9)`,
        [
          adjustment.item_id,
          adjustment.warehouse_id,
          adjustment.bin_id,
          batchId,
          adjustment.quantity_delta,
          adjustment.id,
          adjustment.adjustment_number,
          req.authUser!.id,
          adjustment.reason,
        ],
      );
      const updatedAdjustment = await client.query(
        `UPDATE stock_adjustments
         SET status = 'APPROVED', approved_by = $2, approved_at = now(), batch_id = COALESCE(batch_id, $3)
         WHERE id = $1 RETURNING *`,
        [req.params.id, req.authUser!.id, batchId],
      );
      return updatedAdjustment.rows[0]!;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'STOCK_ADJUSTMENT_APPROVED',
      entityType: 'STOCK_ADJUSTMENT',
      entityId: req.params.id,
      after: { status: 'APPROVED' },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, mapAdjustment(updated));
  }),
);

router.post(
  '/adjustments/:id/reject',
  requireRoles('FINANCE_OFFICER'),
  validate({ params: z.object({ id: z.string().uuid() }), body: z.object({ reason: z.string().min(3).max(500) }) }),
  asyncHandler(async (req, res) => {
    const result = await query(
      `UPDATE stock_adjustments
       SET status = 'REJECTED', approved_by = $2, approved_at = now(), rejection_reason = $3
       WHERE id = $1 AND status = 'PENDING' RETURNING *`,
      [req.params.id, req.authUser!.id, (req.body as { reason: string }).reason],
    );
    if (!result.rows[0]) throw new ConflictError('Adjustment does not exist or is not pending');
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'STOCK_ADJUSTMENT_REJECTED',
      entityType: 'STOCK_ADJUSTMENT',
      entityId: req.params.id,
      after: { status: 'REJECTED' },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, mapAdjustment(result.rows[0]));
  }),
);

function mapAdjustment(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    adjustmentNumber: row.adjustment_number,
    itemId: row.item_id,
    sku: row.sku,
    itemName: row.item_name,
    uom: row.uom,
    warehouseId: row.warehouse_id,
    warehouseName: row.warehouse_name,
    binId: row.bin_id,
    batchId: row.batch_id,
    batchNumber: row.batch_number,
    quantityDelta: Number(row.quantity_delta),
    reason: row.reason,
    status: row.status,
    requestedBy: row.requested_by,
    requestedByName: row.requested_by_name,
    approvedBy: row.approved_by,
    approvedByName: row.approved_by_name,
    approvedAt: row.approved_at,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at,
  };
}

export default router;
