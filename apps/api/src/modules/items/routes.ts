import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db';
import { writeAudit } from '../../lib/audit';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { asyncHandler, parsePagination, paginationMeta, sendCreated, sendData } from '../../lib/http';
import { requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();

const itemSchema = z.object({
  sku: z.string().min(2).max(40).regex(/^[A-Za-z0-9._-]+$/),
  barcode: z.string().min(3).max(80).optional().nullable(),
  name: z.string().min(2).max(200),
  description: z.string().max(1000).optional().nullable(),
  itemType: z.enum(['RAW_MATERIAL', 'COMPONENT', 'FINISHED_GOOD', 'CONSUMABLE']),
  uom: z.string().min(1).max(20),
  category: z.string().max(80).optional(),
  standardCost: z.coerce.number().min(0).optional(),
  reorderPoint: z.coerce.number().min(0).optional(),
  safetyStock: z.coerce.number().min(0).optional(),
  leadTimeDays: z.coerce.number().int().min(0).max(365).optional(),
  isBatchTracked: z.boolean().optional(),
  requiresQualityCheck: z.boolean().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  conversions: z
    .array(
      z.object({
        fromUom: z.string().min(1).max(20),
        toUom: z.string().min(1).max(20),
        factor: z.coerce.number().positive(),
      }),
    )
    .max(20)
    .optional(),
});

const listQuery = z.object({
  q: z.string().max(100).optional(),
  type: z.enum(['RAW_MATERIAL', 'COMPONENT', 'FINISHED_GOOD', 'CONSUMABLE']).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query, 200);
    const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : null;
    const type = typeof req.query.type === 'string' ? req.query.type : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const where = `WHERE ($1::text IS NULL OR name ILIKE $1 OR sku ILIKE $1 OR barcode ILIKE $1)
      AND ($2::text IS NULL OR item_type = $2)
      AND ($3::text IS NULL OR status = $3)`;
    const [rows, count] = await Promise.all([
      query(`SELECT * FROM items ${where} ORDER BY name ASC LIMIT $4 OFFSET $5`, [
        q,
        type,
        status,
        pageSize,
        offset,
      ]),
      query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM items ${where}`, [q, type, status]),
    ]);
    sendData(res, rows.rows.map(mapItem), paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize));
  }),
);

router.get(
  '/barcode/:code',
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT i.*, COALESCE(s.on_hand, 0) AS on_hand, COALESCE(s.available, 0) AS available
       FROM items i
       LEFT JOIN (
         SELECT item_id, SUM(on_hand) AS on_hand, SUM(available) AS available
         FROM v_stock_available GROUP BY item_id
       ) s ON s.item_id = i.id
       WHERE i.barcode = $1 OR i.sku = $1`,
      [req.params.code],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundError('Item');
    sendData(res, { ...mapItem(row), onHand: Number(row.on_hand), available: Number(row.available) });
  }),
);

router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await query('SELECT * FROM items WHERE id = $1', [req.params.id]);
    const row = result.rows[0];
    if (!row) throw new NotFoundError('Item');
    const conversions = await query(
      'SELECT from_uom, to_uom, factor FROM item_unit_conversions WHERE item_id = $1 ORDER BY from_uom',
      [req.params.id],
    );
    sendData(res, { ...mapItem(row), conversions: conversions.rows });
  }),
);

router.post(
  '/',
  requireRoles('PROCUREMENT_OFFICER', 'PRODUCTION_PLANNER'),
  validate({ body: itemSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof itemSchema>;
    const created = await withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO items
          (sku, barcode, name, description, item_type, uom, category, standard_cost,
           reorder_point, safety_stock, lead_time_days, is_batch_tracked, requires_quality_check, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING *`,
        [
          body.sku.toUpperCase(),
          body.barcode ?? null,
          body.name,
          body.description ?? null,
          body.itemType,
          body.uom.toUpperCase(),
          body.category ?? 'General',
          body.standardCost ?? 0,
          body.reorderPoint ?? 0,
          body.safetyStock ?? 0,
          body.leadTimeDays ?? 7,
          body.isBatchTracked ?? true,
          body.requiresQualityCheck ?? false,
          body.status ?? 'ACTIVE',
        ],
      );
      const item = result.rows[0]!;
      for (const conversion of body.conversions ?? []) {
        await client.query(
          `INSERT INTO item_unit_conversions (item_id, from_uom, to_uom, factor)
           VALUES ($1, $2, $3, $4)`,
          [item.id, conversion.fromUom.toUpperCase(), conversion.toUom.toUpperCase(), conversion.factor],
        );
      }
      return item;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'ITEM_CREATED',
      entityType: 'ITEM',
      entityId: String(created.id),
      after: created,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendCreated(res, mapItem(created));
  }),
);

router.patch(
  '/:id',
  requireRoles('PROCUREMENT_OFFICER', 'PRODUCTION_PLANNER'),
  validate({ params: idParams, body: itemSchema.partial().omit({ conversions: true }) }),
  asyncHandler(async (req, res) => {
    const body = req.body as Partial<z.infer<typeof itemSchema>>;
    const existing = await query('SELECT * FROM items WHERE id = $1', [req.params.id]);
    if (!existing.rows[0]) throw new NotFoundError('Item');
    const mapping: Record<string, string> = {
      sku: 'sku',
      barcode: 'barcode',
      name: 'name',
      description: 'description',
      itemType: 'item_type',
      uom: 'uom',
      category: 'category',
      standardCost: 'standard_cost',
      reorderPoint: 'reorder_point',
      safetyStock: 'safety_stock',
      leadTimeDays: 'lead_time_days',
      isBatchTracked: 'is_batch_tracked',
      requiresQualityCheck: 'requires_quality_check',
      status: 'status',
    };
    const fields: string[] = [];
    const values: unknown[] = [];
    for (const [key, column] of Object.entries(mapping)) {
      if (key in body) {
        values.push(body[key as keyof typeof body]);
        fields.push(`${column} = $${values.length}`);
      }
    }
    if (fields.length === 0) throw new ValidationError('No fields supplied to update');
    values.push(req.params.id);
    const result = await query(
      `UPDATE items SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'ITEM_UPDATED',
      entityType: 'ITEM',
      entityId: req.params.id,
      before: existing.rows[0],
      after: result.rows[0],
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, mapItem(result.rows[0]!));
  }),
);

router.post(
  '/:id/conversions',
  requireRoles('PROCUREMENT_OFFICER', 'PRODUCTION_PLANNER'),
  validate({
    params: idParams,
    body: z.object({ fromUom: z.string().min(1), toUom: z.string().min(1), factor: z.coerce.number().positive() }),
  }),
  asyncHandler(async (req, res) => {
    const body = req.body as { fromUom: string; toUom: string; factor: number };
    if (body.fromUom.toUpperCase() === body.toUom.toUpperCase()) {
      throw new ValidationError('From and to units must differ');
    }
    const result = await query(
      `INSERT INTO item_unit_conversions (item_id, from_uom, to_uom, factor)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (item_id, from_uom, to_uom) DO UPDATE SET factor = EXCLUDED.factor
       RETURNING from_uom, to_uom, factor`,
      [req.params.id, body.fromUom.toUpperCase(), body.toUom.toUpperCase(), body.factor],
    );
    sendCreated(res, result.rows[0]);
  }),
);

function mapItem(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    sku: row.sku,
    barcode: row.barcode,
    name: row.name,
    description: row.description,
    itemType: row.item_type,
    uom: row.uom,
    category: row.category,
    standardCost: Number(row.standard_cost),
    reorderPoint: Number(row.reorder_point),
    safetyStock: Number(row.safety_stock),
    leadTimeDays: row.lead_time_days,
    isBatchTracked: row.is_batch_tracked,
    requiresQualityCheck: row.requires_quality_check,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export default router;
