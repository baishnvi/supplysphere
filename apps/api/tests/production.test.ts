import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app, auth, ids, login, resetDatabase, seedBase } from './helpers';

beforeEach(async () => {
  await resetDatabase();
  await seedBase();
});

describe('production, quality and dispatch workflow', () => {
  it('runs the full work order journey from BOM to dispatch', async () => {
    const planner = await login('planner');
    const quality = await login('quality');
    const warehouse = await login('warehouse');

    const created = await request(app)
      .post('/api/v1/work-orders')
      .set(auth(planner.token))
      .send({ itemId: ids.pump, plantId: ids.plant, warehouseId: ids.whRaw, plannedQty: 10 });
    expect(created.status).toBe(201);
    const woId = created.body.data.id;

    const released = await request(app)
      .post(`/api/v1/work-orders/${woId}/release`)
      .set(auth(planner.token));
    expect(released.status).toBe(200);
    expect(released.body.data.status).toBe('RELEASED');
    expect(released.body.data.reservations).toHaveLength(3);

    const issued = await request(app)
      .post(`/api/v1/work-orders/${woId}/issue-materials`)
      .set(auth(warehouse.token));
    expect(issued.status).toBe(200);
    expect(issued.body.data.status).toBe('IN_PROGRESS');
    expect(issued.body.data.issues.length).toBeGreaterThanOrEqual(3);

    const completed = await request(app)
      .post(`/api/v1/work-orders/${woId}/complete`)
      .set(auth(planner.token))
      .send({ producedQty: 8 });
    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe('COMPLETED');
    expect(completed.body.data.producedQty).toBe(8);
    expect(completed.body.data.productionBatches).toHaveLength(1);
    expect(completed.body.data.productionBatches[0].status).toBe('QUALITY_HOLD');
    expect(completed.body.data.inspections[0].status).toBe('PENDING');

    const batchId = completed.body.data.productionBatches[0].batchId;
    const pending = await request(app)
      .get('/api/v1/quality/inspections?status=PENDING&referenceType=PRODUCTION_BATCH')
      .set(auth(quality.token));
    expect(pending.status).toBe(200);
    expect(pending.body.data.length).toBeGreaterThanOrEqual(1);
    const inspection = pending.body.data.find(
      (row: { workOrderId: string }) => row.workOrderId === woId,
    );
    expect(inspection).toBeTruthy();

    const passed = await request(app)
      .post(`/api/v1/quality/inspections/${inspection.id}/complete`)
      .set(auth(quality.token))
      .send({
        status: 'PASSED',
        notes: 'All checks passed',
        checklist: { visual: 'pass', dimensions: 'pass', functional: 'pass' },
      });
    expect(passed.status).toBe(200);
    expect(passed.body.data.disposition).toBe('RELEASE');

    const batch = await request(app)
      .get('/api/v1/quality/inspections/' + inspection.id)
      .set(auth(quality.token));
    expect(batch.body.data.batchStatus).toBe('RELEASED');

    const dispatch = await request(app)
      .post('/api/v1/dispatches')
      .set(auth(warehouse.token))
      .send({
        warehouseId: ids.whRaw,
        customerName: 'Northwind Pumps',
        customerReference: 'NW-42',
        lines: [{ itemId: ids.pump, batchId, quantity: 8 }],
      });
    expect(dispatch.status).toBe(201);
    expect(dispatch.body.data.status).toBe('DRAFT');

    const shipped = await request(app)
      .post(`/api/v1/dispatches/${dispatch.body.data.id}/ship`)
      .set(auth(warehouse.token))
      .send({ carrier: 'Test Freight' });
    expect(shipped.status).toBe(200);
    expect(shipped.body.data.status).toBe('SHIPPED');
    expect(shipped.body.data.trackingNumber).toMatch(/^TRK-/);

    const shippedAgain = await request(app)
      .post(`/api/v1/dispatches/${dispatch.body.data.id}/ship`)
      .set(auth(warehouse.token));
    expect(shippedAgain.status).toBe(200);
    expect(shippedAgain.body.meta.alreadyShipped).toBe(true);

    const trace = await request(app)
      .get(`/api/v1/inventory/traceability/${batchId}`)
      .set(auth(warehouse.token));
    expect(trace.status).toBe(200);
    expect(trace.body.data.consumedIn.length >= 0).toBe(true);
  });

  it('blocks release when materials are short and records no partial reservation', async () => {
    const planner = await login('planner');
    const created = await request(app)
      .post('/api/v1/work-orders')
      .set(auth(planner.token))
      .send({ itemId: ids.pump, plantId: ids.plant, warehouseId: ids.whRaw, plannedQty: 1000 });
    expect(created.status).toBe(201);
    const released = await request(app)
      .post(`/api/v1/work-orders/${created.body.data.id}/release`)
      .set(auth(planner.token));
    expect(released.status).toBe(409);
    expect(released.body.error.details.shortages.length).toBeGreaterThan(0);

    const detail = await request(app)
      .get(`/api/v1/work-orders/${created.body.data.id}`)
      .set(auth(planner.token));
    expect(detail.body.data.status).toBe('DRAFT');
    expect(detail.body.data.reservations).toHaveLength(0);
  });

  it('prevents over-production and handles quality rejection', async () => {
    const planner = await login('planner');
    const quality = await login('quality');

    const created = await request(app)
      .post('/api/v1/work-orders')
      .set(auth(planner.token))
      .send({ itemId: ids.pump, plantId: ids.plant, warehouseId: ids.whRaw, plannedQty: 5 });
    const woId = created.body.data.id;
    await request(app).post(`/api/v1/work-orders/${woId}/release`).set(auth(planner.token)).expect(200);

    const tooMuch = await request(app)
      .post(`/api/v1/work-orders/${woId}/complete`)
      .set(auth(planner.token))
      .send({ producedQty: 6 });
    expect(tooMuch.status).toBe(422);

    const completed = await request(app)
      .post(`/api/v1/work-orders/${woId}/complete`)
      .set(auth(planner.token))
      .send({ producedQty: 5 });
    expect(completed.status).toBe(200);
    const inspection = completed.body.data.inspections[0];

    const failed = await request(app)
      .post(`/api/v1/quality/inspections/${inspection.id}/complete`)
      .set(auth(quality.token))
      .send({ status: 'FAILED', notes: 'Dimensional failure' });
    expect(failed.status).toBe(200);
    expect(failed.body.data.disposition).toBe('REJECT');

    const duplicate = await request(app)
      .post(`/api/v1/quality/inspections/${inspection.id}/complete`)
      .set(auth(quality.token))
      .send({ status: 'PASSED' });
    expect(duplicate.status).toBe(409);
  });

  it('validates BOM activation and detects missing unit conversion', async () => {
    const planner = await login('planner');
    const draft = await request(app)
      .post('/api/v1/boms')
      .set(auth(planner.token))
      .send({
        itemId: ids.valve,
        outputQty: 1,
        outputUom: 'PCS',
        lines: [{ componentItemId: ids.alum, quantityPer: 1, uom: 'BOX', scrapPercent: 0 }],
      });
    expect(draft.status).toBe(201);
    const validation = await request(app)
      .post(`/api/v1/boms/${draft.body.data.id}/validate`)
      .set(auth(planner.token));
    expect(validation.status).toBe(200);
    expect(validation.body.data.valid).toBe(false);
    expect(validation.body.data.errors.join(' ')).toContain('unit conversion');

    const activation = await request(app)
      .post(`/api/v1/boms/${draft.body.data.id}/activate`)
      .set(auth(planner.token));
    expect(activation.status).toBe(422);

    const validDraft = await request(app)
      .post('/api/v1/boms')
      .set(auth(planner.token))
      .send({
        itemId: ids.valve,
        outputQty: 1,
        outputUom: 'PCS',
        lines: [
          { componentItemId: ids.steel, quantityPer: 2, uom: 'KG', scrapPercent: 0 },
          { componentItemId: ids.bolt, quantityPer: 0.05, uom: 'BOX', scrapPercent: 0 },
        ],
      });
    expect(validDraft.status).toBe(201);
    const activated = await request(app)
      .post(`/api/v1/boms/${validDraft.body.data.id}/activate`)
      .set(auth(planner.token));
    expect(activated.status).toBe(200);
    expect(activated.body.data.status).toBe('ACTIVE');

    const oldBom = await request(app).get(`/api/v1/boms/${ids.bomValve}`).set(auth(planner.token));
    expect(oldBom.body.data.status).toBe('OBSOLETE');
  });

  it('rejects dispatch of a batch that is not quality released', async () => {
    const planner = await login('planner');
    const warehouse = await login('warehouse');
    const created = await request(app)
      .post('/api/v1/work-orders')
      .set(auth(planner.token))
      .send({ itemId: ids.pump, plantId: ids.plant, warehouseId: ids.whRaw, plannedQty: 2 });
    const woId = created.body.data.id;
    await request(app).post(`/api/v1/work-orders/${woId}/release`).set(auth(planner.token)).expect(200);
    const completed = await request(app)
      .post(`/api/v1/work-orders/${woId}/complete`)
      .set(auth(planner.token))
      .send({ producedQty: 2 });
    const batchId = completed.body.data.productionBatches[0].batchId;
    const dispatch = await request(app)
      .post('/api/v1/dispatches')
      .set(auth(warehouse.token))
      .send({
        warehouseId: ids.whRaw,
        customerName: 'Blocked Customer',
        lines: [{ itemId: ids.pump, batchId, quantity: 1 }],
      });
    expect(dispatch.status).toBe(409);
    expect(dispatch.body.error.message).toContain('quality-released');
  });
});
