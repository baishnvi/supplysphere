import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db';
import { writeAudit } from '../../lib/audit';
import { enqueueJob } from '../../lib/events';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/errors';
import { asyncHandler, documentNumber, paginationMeta, parsePagination, sendCreated, sendData } from '../../lib/http';
import { assertWarehouseAccess, requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();

const receiptLineSchema = z.object({
  poLineId: z.string().uuid(),
  quantity: z.coerce.number().positive().max(1_000_000),
  uom: z.string().min(1).max(20),
  unitCost: z.coerce.number().nonnegative().max(10_000_000),
  batchNumber: z.string().min(1).max(80).optional().nullable(),
  manufactureDate: z.string().date().optional().nullable(),
  expiryDate: z.string().date().optional().nullable(),
});

const createSchema = z.object({
  poId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  notes: z.string().max(1000).optional().nullable(),
  idempotencyKey: z.string().min(8).max(100).optional(),
  lines: z.array(receiptLineSchema).min(1).max(100),
});

const listQuery = z.object({
  q: z.string().max(100).optional(),
  status: z.enum(['DRAFT', 'POSTED', 'CANCELLED']).optional(),
  poId: z.string().uuid().optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const poId = typeof req.query.poId === 'string' ? req.query.poId : null;
    const where = `WHERE ($1::text IS NULL OR gr.receipt_number ILIKE $1 OR po.po_number ILIKE $1)
      AND ($2::text IS NULL OR gr.status = $2) AND ($3::uuid IS NULL OR gr.po_id = $3)`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT gr.*, po.po_number, po.supplier_id, s.name AS supplier_name,
                w.name AS warehouse_name, u.full_name AS received_by_name,
                (SELECT COUNT(*)::int FROM goods_receipt_lines l WHERE l.receipt_id = gr.id) AS line_count
         FROM goods_receipts gr
         JOIN purchase_orders po ON po.id = gr.po_id
         JOIN suppliers s ON s.id = po.supplier_id
         JOIN warehouses w ON w.id = gr.warehouse_id
         JOIN users u ON u.id = gr.received_by
         ${where}
         ORDER BY gr.created_at DESC LIMIT $4 OFFSET $5`,
        [q, status, poId, pageSize, offset],
      ),
      query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM goods_receipts gr
         JOIN purchase_orders po ON po.id = gr.po_id ${where}`,
        [q, status, poId],
      ),
    ]);
    sendData(res, rows.rows.map(mapReceipt), paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize));
  }),
);

router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const detail = await fetchReceipt(req.params.id);
    if (!detail) throw new NotFoundError('Goods receipt');
    sendData(res, detail);
  }),
);

router.post(
  '/',
  requireRoles('WAREHOUSE_OPERATOR', 'PROCUREMENT_OFFICER'),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof createSchema>;
    const idempotencyKey = body.idempotencyKey ?? (req.header('idempotency-key') || undefined) ?? undefined;
    if (idempotencyKey) {
      const existing = await query('SELECT id FROM goods_receipts WHERE idempotency_key = $1', [
        idempotencyKey,
      ]);
      if (existing.rows[0]) {
        sendData(res, await fetchReceipt(String(existing.rows[0].id)), 200, { idempotentReplay: true });
        return;
      }
    }
    assertWarehouseAccess(req.authUser!, body.warehouseId);
    const warehouse = await query('SELECT id FROM warehouses WHERE id = $1', [body.warehouseId]);
    if (!warehouse.rows[0]) throw new NotFoundError('Warehouse');

    const po = await query('SELECT * FROM purchase_orders WHERE id = $1', [body.poId]);
    const poRow = po.rows[0];
    if (!poRow) throw new NotFoundError('Purchase order');
    if (!['APPROVED', 'PARTIALLY_RECEIVED'].includes(String(poRow.status))) {
      throw new ConflictError('Goods can only be received against an approved or partially received purchase order');
    }

    const poLines = await query(
      'SELECT * FROM purchase_order_lines WHERE po_id = $1',
      [body.poId],
    );
    const byId = new Map(poLines.rows.map((row) => [String(row.id), row]));
    for (const line of body.lines) {
      const poLine = byId.get(line.poLineId);
      if (!poLine) throw new ValidationError('A receipt line references another purchase order');
      if (line.uom.toUpperCase() !== String(poLine.uom).toUpperCase()) {
        throw new ValidationError(`UOM mismatch for line ${line.poLineId}: expected ${poLine.uom}`);
      }
    }

    const created = await withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO goods_receipts (receipt_number, po_id, warehouse_id, received_by, notes, idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [
          documentNumber('GR'),
          body.poId,
          body.warehouseId,
          req.authUser!.id,
          body.notes ?? null,
          idempotencyKey ?? null,
        ],
      );
      const receipt = result.rows[0]!;
      for (const line of body.lines) {
        const poLine = byId.get(line.poLineId)!;
        const batchNumber = line.batchNumber ?? documentNumber('BATCH');
        await client.query(
          `INSERT INTO goods_receipt_lines
            (receipt_id, po_line_id, item_id, quantity, uom, unit_cost,
             batch_number, manufacture_date, expiry_date)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            receipt.id,
            line.poLineId,
            poLine.item_id,
            line.quantity,
            line.uom.toUpperCase(),
            line.unitCost,
            batchNumber,
            line.manufactureDate ?? null,
            line.expiryDate ?? null,
          ],
        );
      }
      return receipt;
    });

    await writeAudit({
      actorId: req.authUser!.id,
      action: 'GOODS_RECEIPT_CREATED',
      entityType: 'GOODS_RECEIPT',
      entityId: String(created.id),
      after: created,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendCreated(res, await fetchReceipt(String(created.id)));
  }),
);

router.post(
  '/:id/post',
  requireRoles('WAREHOUSE_OPERATOR', 'PROCUREMENT_OFFICER'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (client) => {
      const receiptResult = await client.query(
        'SELECT * FROM goods_receipts WHERE id = $1 FOR UPDATE',
        [req.params.id],
      );
      const receipt = receiptResult.rows[0];
      if (!receipt) throw new NotFoundError('Goods receipt');
      if (receipt.status === 'POSTED') {
        return { receipt, alreadyPosted: true, lines: [] as Record<string, unknown>[] };
      }
      if (receipt.status !== 'DRAFT') throw new ConflictError(`Cannot post a ${receipt.status} receipt`);
      assertWarehouseAccess(req.authUser!, String(receipt.warehouse_id));

      const poResult = await client.query('SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE', [
        receipt.po_id,
      ]);
      const po = poResult.rows[0];
      if (!po) throw new NotFoundError('Purchase order');
      if (!['APPROVED', 'PARTIALLY_RECEIVED'].includes(String(po.status))) {
        throw new ConflictError(`Purchase order is ${po.status} and cannot receive goods`);
      }

      const lines = await client.query(
        `SELECT grl.*, pol.ordered_qty, pol.received_qty AS po_received_qty, pol.item_id AS po_item_id,
                i.name AS item_name, i.requires_quality_check, i.is_batch_tracked
         FROM goods_receipt_lines grl
         JOIN purchase_order_lines pol ON pol.id = grl.po_line_id
         JOIN items i ON i.id = grl.item_id
         WHERE grl.receipt_id = $1
         ORDER BY grl.id`,
        [req.params.id],
      );
      if (lines.rows.length === 0) throw new ValidationError('Receipt has no lines');

      for (const line of lines.rows) {
        const ordered = Number(line.ordered_qty);
        const alreadyReceived = Number(line.po_received_qty);
        const receiving = Number(line.quantity);
        const tolerance = ordered * 0.05;
        if (alreadyReceived + receiving > ordered + tolerance) {
          throw new ConflictError(
            `Receipt exceeds ordered quantity for ${line.item_name}. Remaining: ${Math.max(
              0,
              ordered - alreadyReceived,
            )}, attempting: ${receiving}`,
          );
        }

        const batchResult = await client.query(
          `INSERT INTO batches (batch_number, item_id, manufacture_date, expiry_date, status, source_type, source_id)
           VALUES ($1,$2,$3,$4,$5,'GOODS_RECEIPT',$6) RETURNING *`,
          [
            line.batch_number ?? documentNumber('BATCH'),
            line.item_id,
            line.manufacture_date,
            line.expiry_date,
            line.requires_quality_check ? 'QUALITY_HOLD' : 'AVAILABLE',
            receipt.id,
          ],
        );
        const batch = batchResult.rows[0]!;

        await client.query(
          `INSERT INTO stock_ledger
            (item_id, warehouse_id, batch_id, transaction_type, quantity, unit_cost,
             reference_type, reference_id, reference_number, created_by, notes)
           VALUES ($1,$2,$3,'PURCHASE_RECEIPT',$4,$5,'GOODS_RECEIPT',$6,$7,$8,$9)`,
          [
            line.item_id,
            receipt.warehouse_id,
            batch.id,
            line.quantity,
            line.unit_cost,
            receipt.id,
            receipt.receipt_number,
            req.authUser!.id,
            `Received against ${po.po_number}`,
          ],
        );

        await client.query(
          'UPDATE purchase_order_lines SET received_qty = received_qty + $2 WHERE id = $1',
          [line.po_line_id, line.quantity],
        );

        if (line.requires_quality_check) {
          await client.query(
            `INSERT INTO quality_inspections
              (inspection_number, reference_type, reference_id, batch_id, status, disposition,
               checklist, created_by)
             VALUES ($1, 'GOODS_RECEIPT', $2, $3, 'PENDING', 'HOLD', $4, $5)`,
            [
              documentNumber('QI'),
              receipt.id,
              batch.id,
              JSON.stringify({ goodsReceipt: true, defaultChecklist: ['quantity', 'condition', 'documentation'] }),
              req.authUser!.id,
            ],
          );
        }
      }

      const remaining = await client.query<{ outstanding: string }>(
        `SELECT COALESCE(SUM(ordered_qty - received_qty), 0)::text AS outstanding
         FROM purchase_order_lines WHERE po_id = $1`,
        [receipt.po_id],
      );
      const outstanding = Number(remaining.rows[0]?.outstanding ?? 0);
      const nextStatus = outstanding <= 0.0001 ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
      await client.query('UPDATE purchase_orders SET status = $2 WHERE id = $1', [
        receipt.po_id,
        nextStatus,
      ]);
      const updatedReceipt = await client.query(
        `UPDATE goods_receipts SET status = 'POSTED' WHERE id = $1 RETURNING *`,
        [req.params.id],
      );
      return { receipt: updatedReceipt.rows[0]!, alreadyPosted: false, lines: lines.rows };
    });

    if (!result.alreadyPosted) {
      await writeAudit({
        actorId: req.authUser!.id,
        action: 'GOODS_RECEIPT_POSTED',
        entityType: 'GOODS_RECEIPT',
        entityId: req.params.id,
        after: { status: 'POSTED', lineCount: result.lines.length },
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      await enqueueJob('recalculate-stock-alerts', { receiptId: req.params.id });
    }
    sendData(
      res,
      await fetchReceipt(req.params.id),
      200,
      result.alreadyPosted ? { alreadyPosted: true } : undefined,
    );
  }),
);

async function fetchReceipt(id: string): Promise<Record<string, unknown> | null> {
  const receiptResult = await query(
    `SELECT gr.*, po.po_number, po.supplier_id, s.name AS supplier_name,
            w.name AS warehouse_name, u.full_name AS received_by_name
     FROM goods_receipts gr
     JOIN purchase_orders po ON po.id = gr.po_id
     JOIN suppliers s ON s.id = po.supplier_id
     JOIN warehouses w ON w.id = gr.warehouse_id
     JOIN users u ON u.id = gr.received_by
     WHERE gr.id = $1`,
    [id],
  );
  const row = receiptResult.rows[0];
  if (!row) return null;
  const lines = await query(
    `SELECT grl.*, i.sku, i.name AS item_name, b.status AS batch_status, b.id AS batch_id
     FROM goods_receipt_lines grl
     JOIN items i ON i.id = grl.item_id
     LEFT JOIN batches b ON b.batch_number = grl.batch_number AND b.item_id = grl.item_id
     WHERE grl.receipt_id = $1 ORDER BY grl.id`,
    [id],
  );
  return {
    ...mapReceipt(row),
    lines: lines.rows.map((line) => ({
      id: line.id,
      poLineId: line.po_line_id,
      itemId: line.item_id,
      sku: line.sku,
      itemName: line.item_name,
      quantity: Number(line.quantity),
      uom: line.uom,
      unitCost: Number(line.unit_cost),
      batchNumber: line.batch_number,
      batchId: line.batch_id,
      batchStatus: line.batch_status,
      manufactureDate: line.manufacture_date,
      expiryDate: line.expiry_date,
    })),
  };
}

function mapReceipt(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    receiptNumber: row.receipt_number,
    poId: row.po_id,
    poNumber: row.po_number,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    warehouseId: row.warehouse_id,
    warehouseName: row.warehouse_name,
    status: row.status,
    receivedBy: row.received_by,
    receivedByName: row.received_by_name,
    receivedAt: row.received_at,
    notes: row.notes,
    lineCount: row.line_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export default router;
