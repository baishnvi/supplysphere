import crypto from 'node:crypto';
import { Router } from 'express';
import { parse } from 'csv-parse/sync';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../../config';
import { query, withTransaction } from '../../db';
import { writeAudit } from '../../lib/audit';
import { IntegrationError, fetchWithRetry, integrationHeaders } from '../../lib/integrationClient';
import { timingSafeEqual } from '../../lib/auth';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { asyncHandler, sendData } from '../../lib/http';
import { authenticate, requireRoles } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
});

function requireMockApiKey(req: Parameters<Parameters<typeof router.get>[1]>[0]): void {
  const token = req.header('x-api-key') ?? '';
  const expected = process.env.SUPPLIER_API_TOKEN ?? 'mock-supplier-token';
  if (!timingSafeEqual(token, expected)) {
    throw new AppError(401, 'INVALID_API_KEY', 'A valid API key is required for this sandbox endpoint');
  }
}

// ---------------------------------------------------------------------------
// Supplier API sandbox
// ---------------------------------------------------------------------------
router.get(
  '/mock-supplier/orders',
  asyncHandler(async (req, res) => {
    requireMockApiKey(req);
    const supplierId = String(req.query.supplierId ?? '');
    if (!supplierId) throw new ValidationError('supplierId query parameter is required');
    const result = await query(
      `SELECT po.po_number, po.status, po.currency, po.total_amount, po.expected_date,
              s.name AS supplier_name, s.code AS supplier_code
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
       WHERE po.supplier_id = $1 AND po.status IN ('APPROVED','PARTIALLY_RECEIVED','RECEIVED')
       ORDER BY po.created_at DESC`,
      [supplierId],
    );
    sendData(res, {
      supplierId,
      orders: result.rows.map((row) => ({
        poNumber: row.po_number,
        status: row.status,
        currency: row.currency,
        totalAmount: Number(row.total_amount),
        expectedDate: row.expected_date,
        supplier: { name: row.supplier_name, code: row.supplier_code },
      })),
      generatedAt: new Date().toISOString(),
    });
  }),
);

router.post(
  '/mock-supplier/acknowledge',
  asyncHandler(async (req, res) => {
    requireMockApiKey(req);
    const body = z.object({ poNumber: z.string().min(3).max(60) }).parse(req.body);
    const result = await query(
      `SELECT po.id FROM purchase_orders po WHERE po.po_number = $1 AND po.status = 'APPROVED'`,
      [body.poNumber],
    );
    if (!result.rows[0]) throw new NotFoundError('Approved purchase order');
    await query('UPDATE purchase_orders SET acknowledged_at = now() WHERE id = $1', [result.rows[0].id]);
    sendData(res, { acknowledged: true, poNumber: body.poNumber, acknowledgedAt: new Date().toISOString() });
  }),
);

// ---------------------------------------------------------------------------
// Shipping provider sandbox
// ---------------------------------------------------------------------------
router.post(
  '/mock-shipping/labels',
  asyncHandler(async (req, res) => {
    const token = req.header('x-api-key') ?? '';
    if (!timingSafeEqual(token, process.env.SHIPPING_API_TOKEN ?? 'mock-shipping-token')) {
      throw new AppError(401, 'INVALID_API_KEY', 'A valid shipping API key is required');
    }
    const body = z
      .object({ dispatchNumber: z.string().min(3), carrier: z.string().optional() })
      .parse(req.body);
    sendData(res, {
      trackingNumber: `TRK-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
      carrier: body.carrier ?? 'SupplySphere Sandbox Freight',
      dispatchNumber: body.dispatchNumber,
      labelUrl: `https://sandbox.invalid/labels/${encodeURIComponent(body.dispatchNumber)}.pdf`,
    });
  }),
);

// ---------------------------------------------------------------------------
// Supplier sync (outbound with timeout + bounded retry)
// ---------------------------------------------------------------------------
router.post(
  '/suppliers/:id/sync',
  authenticate,
  requireRoles('PROCUREMENT_OFFICER'),
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const supplier = await query('SELECT * FROM suppliers WHERE id = $1', [req.params.id]);
    if (!supplier.rows[0]) throw new NotFoundError('Supplier');
    try {
      // The demo supplier API lives on this service. Use an absolute URL based on the
      // incoming request so local, test and container environments all work.
      const protocol = req.protocol;
      const host = req.get('host');
      const url = `${protocol}://${host}/api/v1/integrations/mock-supplier/orders?supplierId=${encodeURIComponent(req.params.id)}`;
      const result = await fetchWithRetry<{ data: { orders: Array<Record<string, unknown>> } }>({
        url,
        headers: integrationHeaders(),
        timeoutMs: 3000,
        retries: 2,
        idempotencyKey: `supplier-sync-${req.params.id}-${new Date().toISOString().slice(0, 13)}`,
      });
      await writeAudit({
        actorId: req.authUser!.id,
        action: 'SUPPLIER_PORTAL_SYNCED',
        entityType: 'SUPPLIER',
        entityId: req.params.id,
        after: { orders: result.data?.orders?.length ?? 0 },
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendData(res, {
        supplierId: req.params.id,
        syncedOrders: result.data?.orders?.length ?? 0,
        orders: result.data?.orders ?? [],
        syncedAt: new Date().toISOString(),
      });
    } catch (error) {
      if (error instanceof IntegrationError) {
        throw new AppError(502, 'UPSTREAM_UNAVAILABLE', 'Supplier sandbox is currently unavailable. Try again later.');
      }
      throw error;
    }
  }),
);

// ---------------------------------------------------------------------------
// CSV import / export
// ---------------------------------------------------------------------------
const importRowSchema = z.object({
  sku: z.string().min(2).max(40),
  name: z.string().min(2).max(200),
  item_type: z.enum(['RAW_MATERIAL', 'COMPONENT', 'FINISHED_GOOD', 'CONSUMABLE']),
  uom: z.string().min(1).max(20),
  category: z.string().max(80).optional(),
  standard_cost: z.coerce.number().min(0).default(0),
  reorder_point: z.coerce.number().min(0).default(0),
  safety_stock: z.coerce.number().min(0).default(0),
  lead_time_days: z.coerce.number().int().min(0).default(7),
  is_batch_tracked: z
    .string()
    .optional()
    .transform((value) => value !== 'false'),
  requires_quality_check: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  barcode: z.string().max(80).optional(),
});

router.post(
  '/imports/items',
  authenticate,
  requireRoles('PROCUREMENT_OFFICER', 'PRODUCTION_PLANNER'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new ValidationError('A CSV file is required in the "file" field');
    let records: unknown[];
    try {
      records = parse(req.file.buffer, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        bom: true,
        relax_column_count: false,
      }) as unknown[];
    } catch {
      throw new ValidationError('The uploaded file is not valid CSV');
    }
    if (records.length === 0) throw new ValidationError('CSV file contains no rows');
    if (records.length > 2000) throw new ValidationError('Import is limited to 2,000 rows per file');

    const errors: Array<{ row: number; message: string; issues?: unknown }> = [];
    const valid: Array<z.infer<typeof importRowSchema>> = [];
    records.forEach((record, index) => {
      const result = importRowSchema.safeParse(record);
      if (!result.success) {
        errors.push({ row: index + 2, message: 'Row validation failed', issues: result.error.flatten() });
      } else {
        valid.push(result.data);
      }
    });
    const skus = valid.map((row) => row.sku.toUpperCase());
    if (new Set(skus).size !== skus.length) {
      errors.push({ row: 0, message: 'CSV contains duplicate SKUs' });
    }
    if (errors.length > 0) throw new ValidationError('CSV validation failed. No rows were imported.', errors);

    const imported = await withTransaction(async (client) => {
      let created = 0;
      let updated = 0;
      for (const row of valid) {
        const existing = await client.query('SELECT id FROM items WHERE sku = $1', [row.sku.toUpperCase()]);
        if (existing.rows[0]) {
          await client.query(
            `UPDATE items SET name=$2, item_type=$3, uom=$4, category=$5, standard_cost=$6,
                    reorder_point=$7, safety_stock=$8, lead_time_days=$9,
                    is_batch_tracked=$10, requires_quality_check=$11, barcode=COALESCE($12, barcode)
             WHERE id=$1`,
            [
              existing.rows[0].id,
              row.name,
              row.item_type,
              row.uom.toUpperCase(),
              row.category ?? 'General',
              row.standard_cost,
              row.reorder_point,
              row.safety_stock,
              row.lead_time_days,
              row.is_batch_tracked,
              row.requires_quality_check,
              row.barcode ?? null,
            ],
          );
          updated += 1;
        } else {
          await client.query(
            `INSERT INTO items
              (sku, name, item_type, uom, category, standard_cost, reorder_point,
               safety_stock, lead_time_days, is_batch_tracked, requires_quality_check, barcode)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [
              row.sku.toUpperCase(),
              row.name,
              row.item_type,
              row.uom.toUpperCase(),
              row.category ?? 'General',
              row.standard_cost,
              row.reorder_point,
              row.safety_stock,
              row.lead_time_days,
              row.is_batch_tracked,
              row.requires_quality_check,
              row.barcode ?? null,
            ],
          );
          created += 1;
        }
      }
      return { created, updated, total: valid.length };
    });
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'ITEMS_CSV_IMPORTED',
      entityType: 'ITEM',
      entityId: null,
      after: imported,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, imported);
  }),
);

router.get(
  '/exports/stock.csv',
  authenticate,
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT i.sku, i.name, i.uom, w.code AS warehouse_code,
              COALESCE(v.on_hand,0) AS on_hand, COALESCE(v.held_qty,0) AS held_qty,
              COALESCE(v.reserved_qty,0) AS reserved_qty, COALESCE(v.available,0) AS available
       FROM items i CROSS JOIN warehouses w
       LEFT JOIN v_stock_available v ON v.item_id = i.id AND v.warehouse_id = w.id
       ORDER BY i.sku, w.code`,
    );
    const escape = (value: unknown): string => {
      const text = String(value ?? '');
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const header = 'sku,name,uom,warehouse_code,on_hand,held_qty,reserved_qty,available\n';
    const body = result.rows
      .map((row) =>
        [
          row.sku,
          row.name,
          row.uom,
          row.warehouse_code,
          row.on_hand,
          row.held_qty,
          row.reserved_qty,
          row.available,
        ]
          .map(escape)
          .join(','),
      )
      .join('\n');
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', 'attachment; filename="supplysphere-stock.csv"');
    res.send(header + body + '\n');
  }),
);

// ---------------------------------------------------------------------------
// Shipping webhook with HMAC verification + event idempotency
// ---------------------------------------------------------------------------
router.post(
  '/webhooks/shipping',
  asyncHandler(async (req, res) => {
    const signature = req.header('x-shipping-signature') ?? '';
    const rawBody = (req as typeof req & { rawBody?: Buffer }).rawBody ?? Buffer.from('');
    const expected = crypto
      .createHmac('sha256', config.SHIPPING_WEBHOOK_SECRET)
      .update(rawBody)
      .digest('hex');
    if (!signature || !timingSafeEqual(signature, expected)) {
      throw new AppError(401, 'INVALID_SIGNATURE', 'Webhook signature verification failed');
    }
    let event: { eventId: string; type: string; dispatchNumber: string; trackingNumber?: string; timestamp?: string };
    try {
      event = z
        .object({
          eventId: z.string().min(1).max(100),
          type: z.enum(['shipment.in_transit', 'shipment.delivered', 'shipment.exception']),
          dispatchNumber: z.string().min(3).max(60),
          trackingNumber: z.string().max(100).optional(),
          timestamp: z.string().optional(),
        })
        .parse(JSON.parse(rawBody.toString('utf8')));
    } catch {
      throw new ValidationError('Webhook payload is invalid');
    }

    const inserted = await query<{ id: string }>(
      `INSERT INTO webhook_events (source, event_id, payload, signature_valid)
       VALUES ('shipping', $1, $2, true)
       ON CONFLICT (source, event_id) DO NOTHING RETURNING id`,
      [event.eventId, JSON.stringify(event)],
    );
    if (!inserted.rows[0]) {
      res.status(200).json({ data: { received: true, duplicate: true } });
      return;
    }
    try {
      if (event.type === 'shipment.delivered') {
        await query(
          `UPDATE dispatches SET status = 'DELIVERED', delivered_at = now(),
                  tracking_number = COALESCE($2, tracking_number)
           WHERE dispatch_number = $1 AND status = 'SHIPPED'`,
          [event.dispatchNumber, event.trackingNumber ?? null],
        );
      } else if (event.type === 'shipment.in_transit') {
        await query(
          `UPDATE dispatches SET tracking_number = COALESCE($2, tracking_number)
           WHERE dispatch_number = $1`,
          [event.dispatchNumber, event.trackingNumber ?? null],
        );
      }
      await query('UPDATE webhook_events SET processed_at = now() WHERE id = $1', [inserted.rows[0].id]);
    } catch (error) {
      await query('UPDATE webhook_events SET processing_error = $2 WHERE id = $1', [
        inserted.rows[0].id,
        error instanceof Error ? error.message.slice(0, 1000) : 'unknown error',
      ]);
      throw error;
    }
    res.status(200).json({ data: { received: true, duplicate: false } });
  }),
);

export default router;
