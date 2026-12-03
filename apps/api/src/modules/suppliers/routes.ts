import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db';
import { writeAudit } from '../../lib/audit';
import { ForbiddenError, NotFoundError } from '../../lib/errors';
import { asyncHandler, parsePagination, paginationMeta, sendCreated, sendData } from '../../lib/http';
import { requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();

const supplierSchema = z.object({
  code: z.string().min(2).max(20).regex(/^[A-Za-z0-9-]+$/),
  name: z.string().min(2).max(200),
  contactName: z.string().max(120).optional().nullable(),
  email: z.string().email().max(254).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
  address: z.string().max(500).optional().nullable(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'BLOCKED']).optional(),
  leadTimeDays: z.coerce.number().int().min(0).max(365).optional(),
  rating: z.coerce.number().min(0).max(5).optional(),
  paymentTerms: z.string().max(40).optional(),
});

const listQuery = z.object({
  q: z.string().max(100).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'BLOCKED']).optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const user = req.authUser!;
    if (user.role === 'SUPPLIER') {
      const own = await query('SELECT * FROM suppliers WHERE id = $1', [user.supplierId]);
      const row = own.rows[0];
      sendData(res, row ? [mapSupplier(row)] : [], { page: 1, pageSize: 1, total: row ? 1 : 0, totalPages: 1 });
      return;
    }
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const where = `WHERE ($1::text IS NULL OR name ILIKE $1 OR code ILIKE $1)
                   AND ($2::text IS NULL OR status = $2)`;
    const [rows, count] = await Promise.all([
      query(`SELECT * FROM suppliers ${where} ORDER BY name ASC LIMIT $3 OFFSET $4`, [q, status, pageSize, offset]),
      query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM suppliers ${where}`, [q, status]),
    ]);
    sendData(
      res,
      rows.rows.map(mapSupplier),
      paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize),
    );
  }),
);

router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const user = req.authUser!;
    if (user.role === 'SUPPLIER' && user.supplierId !== req.params.id) {
      throw new ForbiddenError('Supplier users can only view their own profile');
    }
    const result = await query('SELECT * FROM suppliers WHERE id = $1', [req.params.id]);
    const row = result.rows[0];
    if (!row) throw new NotFoundError('Supplier');
    sendData(res, mapSupplier(row));
  }),
);

router.post(
  '/',
  requireRoles('PROCUREMENT_OFFICER'),
  validate({ body: supplierSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof supplierSchema>;
    const result = await query(
      `INSERT INTO suppliers
        (code, name, contact_name, email, phone, address, status, lead_time_days, rating, payment_terms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        body.code.toUpperCase(),
        body.name,
        body.contactName ?? null,
        body.email ?? null,
        body.phone ?? null,
        body.address ?? null,
        body.status ?? 'ACTIVE',
        body.leadTimeDays ?? 7,
        body.rating ?? 3,
        body.paymentTerms ?? 'NET30',
      ],
    );
    const supplier = result.rows[0]!;
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'SUPPLIER_CREATED',
      entityType: 'SUPPLIER',
      entityId: String(supplier.id),
      after: supplier,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendCreated(res, mapSupplier(supplier));
  }),
);

router.patch(
  '/:id',
  requireRoles('PROCUREMENT_OFFICER'),
  validate({ params: idParams, body: supplierSchema.partial() }),
  asyncHandler(async (req, res) => {
    const body = req.body as Partial<z.infer<typeof supplierSchema>>;
    const existing = await query('SELECT * FROM suppliers WHERE id = $1', [req.params.id]);
    if (!existing.rows[0]) throw new NotFoundError('Supplier');
    const fields: string[] = [];
    const values: unknown[] = [];
    const mapping: Record<string, string> = {
      code: 'code',
      name: 'name',
      contactName: 'contact_name',
      email: 'email',
      phone: 'phone',
      address: 'address',
      status: 'status',
      leadTimeDays: 'lead_time_days',
      rating: 'rating',
      paymentTerms: 'payment_terms',
    };
    for (const [key, column] of Object.entries(mapping)) {
      if (key in body) {
        values.push(key === 'code' && typeof body.code === 'string' ? body.code.toUpperCase() : body[key as keyof typeof body]);
        fields.push(`${column} = $${values.length}`);
      }
    }
    if (fields.length === 0) {
      sendData(res, mapSupplier(existing.rows[0]));
      return;
    }
    values.push(req.params.id);
    const result = await query(
      `UPDATE suppliers SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'SUPPLIER_UPDATED',
      entityType: 'SUPPLIER',
      entityId: req.params.id,
      before: existing.rows[0],
      after: result.rows[0],
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, mapSupplier(result.rows[0]!));
  }),
);

function mapSupplier(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    contactName: row.contact_name,
    email: row.email,
    phone: row.phone,
    address: row.address,
    status: row.status,
    leadTimeDays: row.lead_time_days,
    rating: Number(row.rating),
    paymentTerms: row.payment_terms,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export default router;
