import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db';
import { asyncHandler, parsePagination, paginationMeta, sendCreated, sendData } from '../../lib/http';
import { hashPassword, type Role } from '../../lib/auth';
import { requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();

const createUserSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(12).max(200),
  fullName: z.string().min(2).max(120),
  role: z.enum([
    'ADMIN',
    'PROCUREMENT_OFFICER',
    'SUPPLIER',
    'WAREHOUSE_OPERATOR',
    'PRODUCTION_PLANNER',
    'QUALITY_INSPECTOR',
    'FINANCE_OFFICER',
  ]),
  plantId: z.string().uuid().optional().nullable(),
  warehouseId: z.string().uuid().optional().nullable(),
  supplierId: z.string().uuid().optional().nullable(),
  approvalLimit: z.coerce.number().min(0).max(100_000_000).optional(),
});

router.get(
  '/',
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = parsePagination(req.query);
    const [rows, count] = await Promise.all([
      query(
        `SELECT id, email, full_name, role, plant_id, warehouse_id, supplier_id,
                approval_limit, is_active, last_login_at, created_at
         FROM users ORDER BY full_name LIMIT $1 OFFSET $2`,
        [pageSize, offset],
      ),
      query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users'),
    ]);
    sendData(res, rows.rows, paginationMeta(Number(count.rows[0]?.count ?? 0), page, pageSize));
  }),
);

router.post(
  '/',
  requireRoles('ADMIN'),
  validate({ body: createUserSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof createUserSchema>;
    const passwordHash = await hashPassword(body.password);
    const result = await query(
      `INSERT INTO users (email, password_hash, full_name, role, plant_id, warehouse_id, supplier_id, approval_limit)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id, email, full_name, role, plant_id, warehouse_id, supplier_id, approval_limit, is_active, created_at`,
      [
        body.email.toLowerCase(),
        passwordHash,
        body.fullName,
        body.role as Role,
        body.plantId ?? null,
        body.warehouseId ?? null,
        body.supplierId ?? null,
        body.approvalLimit ?? 0,
      ],
    );
    sendCreated(res, result.rows[0]);
  }),
);

export default router;
