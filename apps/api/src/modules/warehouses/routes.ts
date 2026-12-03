import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db';
import { NotFoundError } from '../../lib/errors';
import { asyncHandler, sendCreated, sendData } from '../../lib/http';
import { requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();

const warehouseSchema = z.object({
  plantId: z.string().uuid(),
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(120),
  address: z.string().max(500).optional().nullable(),
});

const binSchema = z.object({
  code: z.string().min(1).max(20),
  name: z.string().min(1).max(120),
  capacity: z.coerce.number().nonnegative().optional().nullable(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT w.*, p.name AS plant_name,
              (SELECT COUNT(*)::int FROM bins b WHERE b.warehouse_id = w.id) AS bin_count
       FROM warehouses w JOIN plants p ON p.id = w.plant_id
       WHERE w.is_active = true
       ORDER BY p.name, w.name`,
    );
    sendData(
      res,
      result.rows.map((row) => ({
        id: row.id,
        plantId: row.plant_id,
        plantName: row.plant_name,
        code: row.code,
        name: row.name,
        address: row.address,
        binCount: row.bin_count,
      })),
    );
  }),
);

router.get(
  '/plants',
  asyncHandler(async (_req, res) => {
    const result = await query('SELECT id, code, name, timezone FROM plants ORDER BY name');
    sendData(res, result.rows);
  }),
);

router.post(
  '/',
  requireRoles('ADMIN'),
  validate({ body: warehouseSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof warehouseSchema>;
    const result = await query(
      `INSERT INTO warehouses (plant_id, code, name, address)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [body.plantId, body.code.toUpperCase(), body.name, body.address ?? null],
    );
    sendCreated(res, result.rows[0]);
  }),
);

router.get(
  '/:id/bins',
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const warehouse = await query('SELECT id FROM warehouses WHERE id = $1', [req.params.id]);
    if (!warehouse.rows[0]) throw new NotFoundError('Warehouse');
    const result = await query('SELECT * FROM bins WHERE warehouse_id = $1 ORDER BY code', [
      req.params.id,
    ]);
    sendData(res, result.rows);
  }),
);

router.post(
  '/:id/bins',
  requireRoles('ADMIN', 'WAREHOUSE_OPERATOR'),
  validate({ params: z.object({ id: z.string().uuid() }), body: binSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof binSchema>;
    const warehouse = await query('SELECT id FROM warehouses WHERE id = $1', [req.params.id]);
    if (!warehouse.rows[0]) throw new NotFoundError('Warehouse');
    const result = await query(
      `INSERT INTO bins (warehouse_id, code, name, capacity)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.params.id, body.code.toUpperCase(), body.name, body.capacity ?? null],
    );
    sendCreated(res, result.rows[0]);
  }),
);

export default router;
