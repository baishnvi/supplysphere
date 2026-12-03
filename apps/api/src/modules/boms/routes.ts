import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db';
import { writeAudit } from '../../lib/audit';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { asyncHandler, paginationMeta, parsePagination, sendCreated, sendData } from '../../lib/http';
import { requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { validateBomStructure } from './service';

const router = Router();

const lineSchema = z.object({
  componentItemId: z.string().uuid(),
  quantityPer: z.coerce.number().positive().max(1_000_000),
  uom: z.string().min(1).max(20),
  scrapPercent: z.coerce.number().min(0).max(99.99).default(0),
});

const createSchema = z.object({
  itemId: z.string().uuid(),
  version: z.coerce.number().int().positive().max(1000).optional(),
  outputQty: z.coerce.number().positive().max(1_000_000).default(1),
  outputUom: z.string().min(1).max(20),
  effectiveFrom: z.string().date().optional(),
  notes: z.string().max(1000).optional().nullable(),
  lines: z.array(lineSchema).min(1).max(200),
});

const idParams = z.object({ id: z.string().uuid() });

router.get(
  '/',
  validate({
    query: z.object({
      q: z.string().max(100).optional(),
      status: z.enum(['DRAFT', 'ACTIVE', 'OBSOLETE']).optional(),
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
    const where = `WHERE ($1::text IS NULL OR i.name ILIKE $1 OR i.sku ILIKE $1)
      AND ($2::text IS NULL OR b.status = $2) AND ($3::uuid IS NULL OR b.item_id = $3)`;
    const [rows, count] = await Promise.all([
      query(
        `SELECT b.*, i.sku, i.name AS item_name, i.uom AS item_uom,
                (SELECT COUNT(*)::int FROM bom_lines l WHERE l.bom_id = b.id) AS line_count,
                u.full_name AS created_by_name
         FROM boms b JOIN items i ON i.id = b.item_id
         LEFT JOIN users u ON u.id = b.created_by
         ${where}
         ORDER BY i.name, b.version DESC LIMIT $4 OFFSET $5`,
        [q, status, itemId, pageSize, offset],
      ),
      query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM boms b JOIN items i ON i.id = b.item_id ${where}`,
        [q, status, itemId],
      ),
    ]);
    sendData(res, rows.rows.map(mapBom), paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize));
  }),
);

router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT b.*, i.sku, i.name AS item_name, i.uom AS item_uom
       FROM boms b JOIN items i ON i.id = b.item_id WHERE b.id = $1`,
      [req.params.id],
    );
    const bom = result.rows[0];
    if (!bom) throw new NotFoundError('BOM');
    const lines = await query(
      `SELECT bl.*, i.sku, i.name AS item_name, i.uom AS item_uom, i.standard_cost
       FROM bom_lines bl JOIN items i ON i.id = bl.component_item_id
       WHERE bl.bom_id = $1 ORDER BY i.name`,
      [req.params.id],
    );
    const validation = await withTransaction((client) => validateBomStructure(client, req.params.id));
    sendData(res, {
      ...mapBom(bom),
      validation,
      lines: lines.rows.map((line) => ({
        id: line.id,
        componentItemId: line.component_item_id,
        sku: line.sku,
        itemName: line.item_name,
        quantityPer: Number(line.quantity_per),
        uom: line.uom,
        itemUom: line.item_uom,
        scrapPercent: Number(line.scrap_percent),
        standardCost: Number(line.standard_cost),
      })),
    });
  }),
);

router.post(
  '/',
  requireRoles('PRODUCTION_PLANNER'),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof createSchema>;
    const ids = body.lines.map((line) => line.componentItemId);
    if (new Set(ids).size !== ids.length) throw new ValidationError('Duplicate component lines are not allowed');
    if (ids.includes(body.itemId)) throw new ValidationError('A BOM cannot contain its own output item');

    const item = await query<{ item_type: string }>('SELECT item_type FROM items WHERE id = $1', [body.itemId]);
    if (!item.rows[0]) throw new NotFoundError('Finished item');
    if (item.rows[0].item_type !== 'FINISHED_GOOD') {
      throw new ValidationError('BOM parent must be a FINISHED_GOOD item');
    }
    const components = await query<{ id: string }>('SELECT id FROM items WHERE id = ANY($1::uuid[]) AND status = $2', [
      ids,
      'ACTIVE',
    ]);
    if (components.rows.length !== ids.length) throw new ValidationError('One or more components are missing or inactive');

    const created = await withTransaction(async (client) => {
      const versionResult = await client.query<{ next_version: number }>(
        'SELECT COALESCE(MAX(version), 0) + 1 AS next_version FROM boms WHERE item_id = $1',
        [body.itemId],
      );
      const version = body.version ?? versionResult.rows[0]!.next_version;
      const result = await client.query(
        `INSERT INTO boms (item_id, version, status, output_qty, output_uom, effective_from, notes, created_by)
         VALUES ($1,$2,'DRAFT',$3,$4,$5,$6,$7) RETURNING *`,
        [
          body.itemId,
          version,
          body.outputQty,
          body.outputUom.toUpperCase(),
          body.effectiveFrom ?? new Date().toISOString().slice(0, 10),
          body.notes ?? null,
          req.authUser!.id,
        ],
      );
      const bom = result.rows[0]!;
      for (const line of body.lines) {
        await client.query(
          `INSERT INTO bom_lines (bom_id, component_item_id, quantity_per, uom, scrap_percent)
           VALUES ($1,$2,$3,$4,$5)`,
          [bom.id, line.componentItemId, line.quantityPer, line.uom.toUpperCase(), line.scrapPercent],
        );
      }
      return bom;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'BOM_CREATED',
      entityType: 'BOM',
      entityId: String(created.id),
      after: created,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendCreated(res, mapBom(created));
  }),
);

router.put(
  '/:id',
  requireRoles('PRODUCTION_PLANNER'),
  validate({
    params: idParams,
    body: z.object({
      outputQty: z.coerce.number().positive().max(1_000_000).optional(),
      outputUom: z.string().min(1).max(20).optional(),
      effectiveFrom: z.string().date().optional(),
      notes: z.string().max(1000).optional().nullable(),
      lines: z.array(lineSchema).min(1).max(200),
    }),
  }),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      outputQty?: number;
      outputUom?: string;
      effectiveFrom?: string;
      notes?: string | null;
      lines: z.infer<typeof lineSchema>[];
    };
    if (new Set(body.lines.map((line) => line.componentItemId)).size !== body.lines.length) {
      throw new ValidationError('Duplicate component lines are not allowed');
    }
    await withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM boms WHERE id = $1 FOR UPDATE', [req.params.id]);
      const bom = current.rows[0];
      if (!bom) throw new NotFoundError('BOM');
      if (bom.status !== 'DRAFT') throw new ConflictError('Only draft BOMs can be edited');
      await client.query(
        `UPDATE boms SET output_qty = COALESCE($2, output_qty), output_uom = COALESCE($3, output_uom),
                          effective_from = COALESCE($4, effective_from), notes = COALESCE($5, notes)
         WHERE id = $1`,
        [req.params.id, body.outputQty ?? null, body.outputUom?.toUpperCase() ?? null, body.effectiveFrom ?? null, body.notes ?? null],
      );
      await client.query('DELETE FROM bom_lines WHERE bom_id = $1', [req.params.id]);
      for (const line of body.lines) {
        await client.query(
          `INSERT INTO bom_lines (bom_id, component_item_id, quantity_per, uom, scrap_percent)
           VALUES ($1,$2,$3,$4,$5)`,
          [req.params.id, line.componentItemId, line.quantityPer, line.uom.toUpperCase(), line.scrapPercent],
        );
      }
    });
    sendData(res, await getBomDetail(req.params.id));
  }),
);

router.post(
  '/:id/validate',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await withTransaction((client) => validateBomStructure(client, req.params.id));
    sendData(res, result);
  }),
);

router.post(
  '/:id/activate',
  requireRoles('PRODUCTION_PLANNER'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const activated = await withTransaction(async (client) => {
      const result = await client.query('SELECT * FROM boms WHERE id = $1 FOR UPDATE', [req.params.id]);
      const bom = result.rows[0];
      if (!bom) throw new NotFoundError('BOM');
      if (bom.status === 'ACTIVE') return bom;
      if (bom.status === 'OBSOLETE') throw new ConflictError('An obsolete BOM cannot be activated');
      const validation = await validateBomStructure(client, req.params.id);
      if (!validation.valid) throw new ValidationError('BOM validation failed', validation);
      await client.query(
        `UPDATE boms SET status = 'OBSOLETE' WHERE item_id = $1 AND status = 'ACTIVE'`,
        [bom.item_id],
      );
      const updated = await client.query(
        `UPDATE boms SET status = 'ACTIVE' WHERE id = $1 RETURNING *`,
        [req.params.id],
      );
      return updated.rows[0]!;
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'BOM_ACTIVATED',
      entityType: 'BOM',
      entityId: req.params.id,
      after: { status: 'ACTIVE' },
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, mapBom(activated));
  }),
);

router.delete(
  '/:id',
  requireRoles('PRODUCTION_PLANNER'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await query(`DELETE FROM boms WHERE id = $1 AND status = 'DRAFT' RETURNING id`, [
      req.params.id,
    ]);
    if (!result.rows[0]) throw new ConflictError('Only draft BOMs can be deleted');
    res.status(204).send();
  }),
);

async function getBomDetail(id: string): Promise<Record<string, unknown>> {
  const result = await query(
    `SELECT b.*, i.sku, i.name AS item_name, i.uom AS item_uom
     FROM boms b JOIN items i ON i.id = b.item_id WHERE b.id = $1`,
    [id],
  );
  if (!result.rows[0]) throw new NotFoundError('BOM');
  const lines = await query(
    `SELECT bl.*, i.sku, i.name AS item_name, i.uom AS item_uom, i.standard_cost
     FROM bom_lines bl JOIN items i ON i.id = bl.component_item_id WHERE bl.bom_id = $1 ORDER BY i.name`,
    [id],
  );
  return {
    ...mapBom(result.rows[0]),
    lines: lines.rows.map((line) => ({
      id: line.id,
      componentItemId: line.component_item_id,
      sku: line.sku,
      itemName: line.item_name,
      quantityPer: Number(line.quantity_per),
      uom: line.uom,
      itemUom: line.item_uom,
      scrapPercent: Number(line.scrap_percent),
      standardCost: Number(line.standard_cost),
    })),
  };
}

function mapBom(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    itemId: row.item_id,
    sku: row.sku,
    itemName: row.item_name,
    itemUom: row.item_uom,
    version: row.version,
    status: row.status,
    outputQty: Number(row.output_qty),
    outputUom: row.output_uom,
    effectiveFrom: row.effective_from,
    notes: row.notes,
    lineCount: row.line_count,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export default router;
