import fs from 'node:fs';
import path from 'node:path';
import express, { type Request } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config';
import { pool, query } from './db';
import { errorHandler, notFoundHandler } from './lib/errors';
import { metricsText, recordRequest } from './lib/metrics';
import { httpLogger, requestIdMiddleware } from './middleware/requestContext';
import { authenticate } from './middleware/auth';
import { generalLimiter, loginLimiter } from './middleware/rateLimit';
import authRoutes from './modules/auth/routes';
import supplierRoutes from './modules/suppliers/routes';
import itemRoutes from './modules/items/routes';
import warehouseRoutes from './modules/warehouses/routes';
import purchaseOrderRoutes from './modules/purchaseOrders/routes';
import goodsReceiptRoutes from './modules/goodsReceipts/routes';
import inventoryRoutes from './modules/inventory/routes';
import bomRoutes from './modules/boms/routes';
import workOrderRoutes from './modules/workOrders/routes';
import qualityRoutes from './modules/quality/routes';
import dispatchRoutes from './modules/dispatch/routes';
import integrationRoutes from './modules/integrations/routes';
import analyticsRoutes from './modules/analytics/routes';
import dashboardRoutes from './modules/dashboard/routes';
import userRoutes from './modules/users/routes';

export function createApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  const allowedOrigins = new Set(
    [config.WEB_PUBLIC_URL, 'http://localhost:3000', 'http://127.0.0.1:3000'].filter(Boolean),
  );
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) return callback(null, true);
        return callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['content-type', 'authorization', 'x-request-id', 'idempotency-key', 'x-api-key'],
      exposedHeaders: ['x-request-id'],
    }),
  );
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buffer) => {
        (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));
  app.use(cookieParser());
  app.use(requestIdMiddleware);
  app.use(httpLogger);
  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
      const route = `${req.baseUrl}${req.route?.path ?? req.path}`;
      recordRequest(req.method, route, res.statusCode, durationMs);
    });
    next();
  });

  // Public operational endpoints
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'supplysphere-api',
      version: process.env.npm_package_version ?? '1.0.0',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });
  app.get('/ready', async (_req, res) => {
    try {
      await query('SELECT 1');
      res.json({ status: 'ready', database: 'up', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: 'not_ready', database: 'down', timestamp: new Date().toISOString() });
    }
  });
  app.get('/metrics', (_req, res) => {
    res.type('text/plain; version=0.0.4').send(metricsText());
  });

  app.get('/api/v1/openapi.yaml', (_req, res) => {
    // Works from the repo root (dev), the compiled dist directory and the Docker image.
    const candidates = [
      path.resolve(process.cwd(), 'openapi.yaml'),
      path.resolve(__dirname, '../../../openapi.yaml'),
      path.resolve(__dirname, '../../openapi.yaml'),
    ];
    const specPath = candidates.find((candidate) => fs.existsSync(candidate));
    if (!specPath) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'OpenAPI specification is not available' },
      });
      return;
    }
    res.sendFile(specPath);
  });
  app.get('/api/v1/docs', (_req, res) => {
    res.type('html').send(`<!doctype html>
<html><head><meta charset="utf-8"><title>SupplySphere API</title>
<style>body{font-family:system-ui;margin:0;background:#f8fafc}header{padding:18px 28px;background:#0f172a;color:#fff}</style>
</head><body><header><h2>SupplySphere API v1</h2></header>
<redoc spec-url="/api/v1/openapi.yaml"></redoc>
<script src="https://cdn.redoc.ly/redoc/latest/bundles/redoc.standalone.js"></script>
</body></html>`);
  });

  app.use('/api/v1/auth/login', loginLimiter);
  app.use('/api/v1/auth', authRoutes);
  // Integration sandbox endpoints enforce API keys or HMAC themselves.
  app.use('/api/v1/integrations', integrationRoutes);

  app.use('/api/v1', generalLimiter);
  app.use('/api/v1', authenticate);
  app.use('/api/v1/suppliers', supplierRoutes);
  app.use('/api/v1/items', itemRoutes);
  app.use('/api/v1/warehouses', warehouseRoutes);
  app.use('/api/v1/purchase-orders', purchaseOrderRoutes);
  app.use('/api/v1/goods-receipts', goodsReceiptRoutes);
  app.use('/api/v1/inventory', inventoryRoutes);
  app.use('/api/v1/boms', bomRoutes);
  app.use('/api/v1/work-orders', workOrderRoutes);
  app.use('/api/v1/quality', qualityRoutes);
  app.use('/api/v1/dispatches', dispatchRoutes);
  app.use('/api/v1/analytics', analyticsRoutes);
  app.use('/api/v1/dashboard', dashboardRoutes);
  app.use('/api/v1/users', userRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  // Surface pool health in readiness logs without leaking credentials.
  pool.on('connect', () => undefined);

  return app;
}
