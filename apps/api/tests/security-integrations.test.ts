import crypto from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app, auth, ids, login, resetDatabase, seedBase } from './helpers';

beforeEach(async () => {
  await resetDatabase();
  await seedBase();
});

describe('security boundaries', () => {
  it('requires authentication for protected APIs', async () => {
    const response = await request(app).get('/api/v1/inventory/balances');
    expect(response.status).toBe(401);
  });

  it('treats SQL-like input as data, not executable SQL', async () => {
    const { token } = await login('procurement');
    const response = await request(app)
      .get('/api/v1/suppliers')
      .query({ q: "' OR 1=1; DROP TABLE users; --" })
      .set(auth(token));
    expect(response.status).toBe(200);
    expect(Array.isArray(response.body.data)).toBe(true);
    expect(response.body.data.length).toBe(0);
  });

  it('enforces supplier-scoped resources and role permissions', async () => {
    const supplier = await login('supplier');
    const profile = await request(app).get(`/api/v1/suppliers/${ids.supplier1}`).set(auth(supplier.token));
    expect(profile.status).toBe(200);
    const other = await request(app).get(`/api/v1/suppliers/${ids.supplier2}`).set(auth(supplier.token));
    expect(other.status).toBe(403);

    const warehouse = await login('warehouse');
    const forbiddenWorkOrder = await request(app)
      .post('/api/v1/work-orders')
      .set(auth(warehouse.token))
      .send({ itemId: ids.pump, plantId: ids.plant, warehouseId: ids.whRaw, plannedQty: 1 });
    expect(forbiddenWorkOrder.status).toBe(403);
  });

  it('does not leak stack traces on unknown routes', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');
    expect(response.status).toBe(401);
    const notFound = await request(app).get('/totally-unknown');
    expect(notFound.status).toBe(404);
    expect(JSON.stringify(notFound.body)).not.toContain('stack');
  });

  it('serves health, readiness and metrics for operations', async () => {
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');
    const ready = await request(app).get('/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.database).toBe('up');
    const metrics = await request(app).get('/metrics');
    expect(metrics.status).toBe(200);
    expect(metrics.text).toContain('supplysphere_http_requests_total');
    const spec = await request(app).get('/api/v1/openapi.yaml');
    expect(spec.status).toBe(200);
    expect(spec.text).toContain('openapi: 3.0.3');
    const docs = await request(app).get('/api/v1/docs');
    expect(docs.status).toBe(200);
    expect(docs.text).toContain('redoc');
  });

  it('exposes barcode lookups and executive dashboards to authenticated users', async () => {
    const warehouse = await login('warehouse');
    const barcode = await request(app).get('/api/v1/items/barcode/STEEL-001').set(auth(warehouse.token));
    expect(barcode.status).toBe(200);
    expect(barcode.body.data.sku).toBe('RM-STEEL');

    const dashboard = await request(app).get('/api/v1/dashboard').set(auth(warehouse.token));
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.scope).toBe('INTERNAL');
    expect(dashboard.body.data.counts).toBeTruthy();
  });

  it('records audit history for privileged operations', async () => {
    const admin = await login('admin');
    const audit = await request(app).get('/api/v1/dashboard/audit').set(auth(admin.token));
    expect(audit.status).toBe(200);
    expect(Array.isArray(audit.body.data)).toBe(true);
    const finance = await login('finance');
    const forbidden = await request(app).get('/api/v1/dashboard/audit').set(auth((await login('warehouse')).token));
    expect(forbidden.status).toBe(403);
    expect(finance.token).toBeTruthy();
  });
});

describe('integrations', () => {
  it('validates CSV imports atomically and exports stock CSV', async () => {
    const procurement = await login('procurement');
    const invalidCsv =
      'sku,name,item_type,uom,standard_cost\nRM-BAD,,RAW_MATERIAL,KG,5\n';
    const invalid = await request(app)
      .post('/api/v1/integrations/imports/items')
      .set(auth(procurement.token))
      .attach('file', Buffer.from(invalidCsv), 'items.csv');
    expect(invalid.status).toBe(422);

    const validCsv =
      'sku,name,item_type,uom,category,standard_cost,reorder_point,safety_stock,lead_time_days,is_batch_tracked,requires_quality_check,barcode\n' +
      'RM-NEW,New Raw Material,RAW_MATERIAL,KG,Metals,4.5,50,20,6,true,false,NEW-BARCODE-1\n';
    const imported = await request(app)
      .post('/api/v1/integrations/imports/items')
      .set(auth(procurement.token))
      .attach('file', Buffer.from(validCsv), 'items.csv');
    expect(imported.status).toBe(200);
    expect(imported.body.data.created).toBe(1);

    const exported = await request(app)
      .get('/api/v1/integrations/exports/stock.csv')
      .set(auth(procurement.token));
    expect(exported.status).toBe(200);
    expect(exported.headers['content-type']).toContain('text/csv');
    expect(exported.text).toContain('sku,name,uom,warehouse_code');
    expect(exported.text).toContain('RM-STEEL');
  });

  it('verifies shipping webhooks and handles duplicate events idempotently', async () => {
    const payload = JSON.stringify({
      eventId: 'evt-delivered-001',
      type: 'shipment.delivered',
      dispatchNumber: 'DSP-TEST-001',
      trackingNumber: 'TRK-TEST-1',
      timestamp: new Date().toISOString(),
    });
    const secret = process.env.SHIPPING_WEBHOOK_SECRET ?? 'test-webhook-secret-at-least-16-char';
    const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');

    const invalid = await request(app)
      .post('/api/v1/integrations/webhooks/shipping')
      .set('content-type', 'application/json')
      .set('x-shipping-signature', 'bad-signature')
      .send(payload);
    expect(invalid.status).toBe(401);

    const first = await request(app)
      .post('/api/v1/integrations/webhooks/shipping')
      .set('content-type', 'application/json')
      .set('x-shipping-signature', signature)
      .send(payload);
    expect(first.status).toBe(200);
    expect(first.body.data.duplicate).toBe(false);

    const second = await request(app)
      .post('/api/v1/integrations/webhooks/shipping')
      .set('content-type', 'application/json')
      .set('x-shipping-signature', signature)
      .send(payload);
    expect(second.status).toBe(200);
    expect(second.body.data.duplicate).toBe(true);

    const warehouse = await login('warehouse');
    const dispatch = await request(app)
      .get(`/api/v1/dispatches/${ids.dispatchShipped}`)
      .set(auth(warehouse.token));
    expect(dispatch.body.data.status).toBe('DELIVERED');
  });

  it('protects the mock supplier API with an API key', async () => {
    const unauthorized = await request(app)
      .get(`/api/v1/integrations/mock-supplier/orders?supplierId=${ids.supplier1}`);
    expect(unauthorized.status).toBe(401);

    const authorized = await request(app)
      .get(`/api/v1/integrations/mock-supplier/orders?supplierId=${ids.supplier1}`)
      .set('x-api-key', 'mock-supplier-token');
    expect(authorized.status).toBe(200);
    expect(authorized.body.data.orders).toEqual([]);
  });

  it('rejects unauthenticated CSV exports', async () => {
    const response = await request(app).get('/api/v1/integrations/exports/stock.csv');
    expect(response.status).toBe(401);
  });
});
