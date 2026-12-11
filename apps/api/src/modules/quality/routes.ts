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

const checklistSchema = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
  .optional();

router.get(
  '/inspections',
  validate({
    query: z.object({
      q: z.string().max(100).optional(),
      status: z.enum(['PENDING', 'PASSED', 'FAILED', 'CONDITIONAL']).optional(),
      referenceType: z.enum(['GOODS_RECEIPT', 'PRODUCTION_BATCH']).optional(),
      page: z.coerce.number().optional(),
      pageSize: z.coerce.number().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const referenceType = typeof req.query.referenceType === 'string' ? req.query.referenceType : null;
    const where = `WHERE ($1::text IS NULL OR qi.inspection_number ILIKE $1 OR b.batch_number ILIKE $1 OR i.name ILIKE $1)
      AND ($2::text IS NULL OR qi.status = $2) AND ($3::text IS NULL OR qi.reference_type = $3)`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT qi.*, b.batch_number, b.status AS batch_status, i.sku, i.name AS item_name, i.uom,
                u.full_name AS inspector_name, c.full_name AS created_by_name,
                pb.work_order_id, wo.wo_number
         FROM quality_inspections qi
         JOIN batches b ON b.id = qi.batch_id
         JOIN items i ON i.id = b.item_id
         LEFT JOIN users u ON u.id = qi.inspector_id
         JOIN users c ON c.id = qi.created_by
         LEFT JOIN production_batches pb ON pb.id = qi.reference_id AND qi.reference_type = 'PRODUCTION_BATCH'
         LEFT JOIN work_orders wo ON wo.id = pb.work_order_id
         ${where}
         ORDER BY qi.created_at DESC LIMIT $4 OFFSET $5`,
        [q, status, referenceType, pageSize, offset],
      ),
      query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM quality_inspections qi
         JOIN batches b ON b.id = qi.batch_id JOIN items i ON i.id = b.item_id ${where}`,
        [q, status, referenceType],
      ),
    ]);
    sendData(res, rows.rows.map(mapInspection), paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize));
  }),
);

router.get(
  '/inspections/:id',
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT qi.*, b.batch_number, b.status AS batch_status, i.sku, i.name AS item_name, i.uom,
              u.full_name AS inspector_name, c.full_name AS created_by_name
       FROM quality_inspections qi
       JOIN batches b ON b.id = qi.batch_id JOIN items i ON i.id = b.item_id
       LEFT JOIN users u ON u.id = qi.inspector_id
       JOIN users c ON c.id = qi.created_by
       WHERE qi.id = $1`,
      [req.params.id],
    );
    if (!result.rows[0]) throw new NotFoundError('Quality inspection');
    sendData(res, mapInspection(result.rows[0]));
  }),
);

router.post(
  '/inspections',
  requireRoles('QUALITY_INSPECTOR'),
  validate({
    body: z.object({
      referenceType: z.enum(['GOODS_RECEIPT', 'PRODUCTION_BATCH']),
      referenceId: z.string().uuid(),
      batchId: z.string().uuid().optional(),
      notes: z.string().max(1000).optional().nullable(),
      checklist: checklistSchema,
    }),
  }),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      referenceType: 'GOODS_RECEIPT' | 'PRODUCTION_BATCH';
      referenceId: string;
      batchId?: string;
      notes?: string | null;
      checklist?: Record<string, string | number | boolean | null>;
    };
    let batchId = body.batchId;
    if (body.referenceType === 'PRODUCTION_BATCH') {
      const pb = await query<{ batch_id: string }>(
        'SELECT batch_id FROM production_batches WHERE id = $1',
        [body.referenceId],
      );
      if (!pb.rows[0]) throw new NotFoundError('Production batch');
      if (batchId && batchId !== pb.rows[0].batch_id) {
        throw new ValidationError('Batch does not belong to the production batch');
      }
      batchId = pb.rows[0].batch_id;
    } else {
      const receipt = await query('SELECT id FROM goods_receipts WHERE id = $1', [body.referenceId]);
      if (!receipt.rows[0]) throw new NotFoundError('Goods receipt');
      if (!batchId) throw new ValidationError('batchId is required for goods receipt inspections');
    }
    const batch = await query('SELECT id FROM batches WHERE id = $1', [batchId]);
    if (!batch.rows[0]) throw new NotFoundError('Batch');

    const created = await query(
      `INSERT INTO quality_inspections
        (inspection_number, reference_type, reference_id, batch_id, status, disposition,
         checklist, notes, created_by)
       VALUES ($1,$2,$3,$4,'PENDING','HOLD',$5,$6,$7) RETURNING *`,
      [
        documentNumber('QI'),
        body.referenceType,
        body.referenceId,
        batchId,
        JSON.stringify(body.checklist ?? {}),
        body.notes ?? null,
        req.authUser!.id,
      ],
    );
    sendCreated(res, mapInspection(created.rows[0]!));
  }),
);

router.post(
  '/inspections/:id/complete',
  requireRoles('QUALITY_INSPECTOR'),
  validate({
    params: z.object({ id: z.string().uuid() }),
    body: z.object({
      status: z.enum(['PASSED', 'FAILED', 'CONDITIONAL']),
      notes: z.string().max(1000).optional().nullable(),
      checklist: checklistSchema,
    }),
  }),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      status: 'PASSED' | 'FAILED' | 'CONDITIONAL';
      notes?: string | null;
      checklist?: Record<string, string | number | boolean | null>;
    };
    const disposition =
      body.status === 'PASSED' ? 'RELEASE' : body.status === 'FAILED' ? 'REJECT' : 'HOLD';
    const batchStatus =
      body.status === 'PASSED' ? 'RELEASED' : body.status === 'FAILED' ? 'REJECTED' : 'QUALITY_HOLD';

    const result = await withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM quality_inspections WHERE id = $1 FOR UPDATE', [
        req.params.id,
      ]);
      const inspection = current.rows[0];
      if (!inspection) throw new NotFoundError('Quality inspection');
      if (inspection.status !== 'PENDING') {
        throw new ConflictError(`Inspection has already been completed as ${inspection.status}`);
      }
      const updated = await client.query(
        `UPDATE quality_inspections
         SET status = $2, disposition = $3, notes = COALESCE($4, notes),
             checklist = COALESCE($5, checklist), inspector_id = $6, inspected_at = now()
         WHERE id = $1 RETURNING *`,
        [
          req.params.id,
          body.status,
          disposition,
          body.notes ?? null,
          body.checklist ? JSON.stringify(body.checklist) : null,
          req.authUser!.id,
        ],
      );
      await client.query('UPDATE batches SET status = $2 WHERE id = $1', [
        inspection.batch_id,
        batchStatus,
      ]);
      if (inspection.reference_type === 'PRODUCTION_BATCH') {
        await client.query(
          `UPDATE production_batches SET status = $2 WHERE id = $1`,
          [inspection.reference_id, batchStatus === 'RELEASED' ? 'RELEASED' : batchStatus === 'REJECTED' ? 'REJECTED' : 'QUALITY_HOLD'],
        );
      }
      return updated.rows[0]!;
    });

    await writeAudit({
      actorId: req.authUser!.id,
      action: 'QUALITY_INSPECTION_COMPLETED',
      entityType: 'QUALITY_INSPECTION',
      entityId: req.params.id,
      after: { status: body.status, disposition },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    await enqueueJob('notify-quality-result', {
      inspectionId: req.params.id,
      status: body.status,
      disposition,
    });
    sendData(res, mapInspection(result));
  }),
);

router.post(
  '/batches/:batchId/hold',
  requireRoles('QUALITY_INSPECTOR'),
  validate({
    params: z.object({ batchId: z.string().uuid() }),
    body: z.object({ reason: z.string().min(3).max(500) }),
  }),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM batches WHERE id = $1 FOR UPDATE', [req.params.batchId]);
      const batch = current.rows[0];
      if (!batch) throw new NotFoundError('Batch');
      if (batch.status === 'CONSUMED') throw new ConflictError('A fully consumed batch cannot be placed on hold');
      const updated = await client.query(
        `UPDATE batches SET status = 'QUALITY_HOLD' WHERE id = $1 RETURNING *`,
        [req.params.batchId],
      );
      return updated.rows[0]!;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'BATCH_PLACED_ON_HOLD',
      entityType: 'BATCH',
      entityId: req.params.batchId,
      after: { status: 'QUALITY_HOLD', reason: (req.body as { reason: string }).reason },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, result);
  }),
);

router.post(
  '/batches/:batchId/release',
  requireRoles('QUALITY_INSPECTOR'),
  validate({ params: z.object({ batchId: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM batches WHERE id = $1 FOR UPDATE', [req.params.batchId]);
      const batch = current.rows[0];
      if (!batch) throw new NotFoundError('Batch');
      if (batch.status === 'REJECTED') throw new ConflictError('A rejected batch cannot be released');
      if (batch.status === 'CONSUMED') throw new ConflictError('A consumed batch cannot be released');
      const updated = await client.query(
        `UPDATE batches SET status = 'RELEASED' WHERE id = $1 RETURNING *`,
        [req.params.batchId],
      );
      await client.query(
        `UPDATE production_batches SET status = 'RELEASED' WHERE batch_id = $1`,
        [req.params.batchId],
      );
      return updated.rows[0]!;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'BATCH_RELEASED',
      entityType: 'BATCH',
      entityId: req.params.batchId,
      after: { status: 'RELEASED' },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, result);
  }),
);

function mapInspection(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    inspectionNumber: row.inspection_number,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    batchId: row.batch_id,
    batchNumber: row.batch_number,
    batchStatus: row.batch_status,
    sku: row.sku,
    itemName: row.item_name,
    uom: row.uom,
    status: row.status,
    disposition: row.disposition,
    checklist: row.checklist,
    notes: row.notes,
    inspectorId: row.inspector_id,
    inspectorName: row.inspector_name,
    createdByName: row.created_by_name,
    workOrderId: row.work_order_id,
    woNumber: row.wo_number,
    inspectedAt: row.inspected_at,
    createdAt: row.created_at,
  };
}

export default router;
