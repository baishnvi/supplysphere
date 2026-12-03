import { Router } from 'express';
import { z } from 'zod';
import { callAnalytics } from '../../lib/analyticsClient';
import { asyncHandler, sendData } from '../../lib/http';
import { validate } from '../../middleware/validate';

const router = Router();

const dateQuery = z.object({
  from: z.string().date().optional(),
  to: z.string().date().optional(),
});

router.get(
  '/supplier-performance',
  validate({
    query: dateQuery.extend({
      supplierId: z.string().uuid().optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(req.query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    if (req.authUser!.role === 'SUPPLIER' && req.authUser!.supplierId) {
      params.set('supplierId', req.authUser!.supplierId);
    }
    sendData(
      res,
      await callAnalytics({
        path: `/api/v1/analytics/supplier-performance?${params.toString()}`,
      }),
    );
  }),
);

router.get(
  '/inventory-aging',
  validate({
    query: dateQuery.extend({ warehouseId: z.string().uuid().optional() }),
  }),
  asyncHandler(async (req, res) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(req.query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    sendData(res, await callAnalytics({ path: `/api/v1/analytics/inventory-aging?${params.toString()}` }));
  }),
);

router.get(
  '/production-yield',
  validate({ query: dateQuery.extend({ itemId: z.string().uuid().optional() }) }),
  asyncHandler(async (req, res) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(req.query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    sendData(res, await callAnalytics({ path: `/api/v1/analytics/production-yield?${params.toString()}` }));
  }),
);

router.get(
  '/order-fulfillment',
  validate({ query: dateQuery }),
  asyncHandler(async (req, res) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(req.query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    sendData(res, await callAnalytics({ path: `/api/v1/analytics/order-fulfillment?${params.toString()}` }));
  }),
);

router.get(
  '/downtime',
  validate({ query: dateQuery }),
  asyncHandler(async (req, res) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(req.query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    sendData(res, await callAnalytics({ path: `/api/v1/analytics/downtime?${params.toString()}` }));
  }),
);

router.post(
  '/mrp',
  validate({
    body: z.object({
      horizonDays: z.coerce.number().int().min(1).max(365).default(30),
      safetyStockFactor: z.coerce.number().min(0).max(5).default(1),
      includeWorkOrders: z.boolean().default(true),
      demand: z
        .array(
          z.object({
            itemId: z.string().uuid(),
            quantity: z.coerce.number().positive().max(1_000_000),
            dueDate: z.string().date(),
          }),
        )
        .max(500)
        .optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const body = req.body;
    sendData(
      res,
      await callAnalytics({
        path: '/api/v1/planning/mrp',
        method: 'POST',
        body,
        idempotencyKey: `mrp-${req.authUser!.id}-${Date.now()}`,
      }),
    );
  }),
);

router.post(
  '/forecast',
  validate({
    body: z.object({
      itemId: z.string().uuid().optional(),
      periods: z.coerce.number().int().min(1).max(24).default(6),
      method: z.enum(['moving_average', 'exponential_smoothing']).default('moving_average'),
    }),
  }),
  asyncHandler(async (req, res) => {
    sendData(
      res,
      await callAnalytics({
        path: '/api/v1/planning/forecast',
        method: 'POST',
        body: req.body,
        idempotencyKey: `forecast-${req.authUser!.id}-${Date.now()}`,
      }),
    );
  }),
);

router.get(
  '/capacity',
  asyncHandler(async (req, res) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(req.query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    sendData(res, await callAnalytics({ path: `/api/v1/planning/capacity?${params.toString()}` }));
  }),
);

router.get(
  '/shortages',
  asyncHandler(async (req, res) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(req.query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    sendData(res, await callAnalytics({ path: `/api/v1/analytics/shortages?${params.toString()}` }));
  }),
);

export default router;
