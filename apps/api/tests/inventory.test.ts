import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app, auth, ids, login, resetDatabase, seedBase } from './helpers';

beforeEach(async () => {
  await resetDatabase();
  await seedBase();
});

describe('inventory ledger, adjustments and concurrency', () => {
  it('keeps an auditable ledger and supports approved stock adjustments', async () => {
    const warehouse = await login('warehouse');
    const finance = await login('finance');
    const requestAdjustment = await request(app)
      .post('/api/v1/inventory/adjustments')
      .set(auth(warehouse.token))
      .send({
        itemId: ids.steel,
        warehouseId: ids.whRaw,
        batchId: ids.batchSteel,
        quantityDelta: -100,
        reason: 'Cycle count variance investigation',
      });
    expect(requestAdjustment.status).toBe(201);
    expect(requestAdjustment.body.data.status).toBe('PENDING');

    const approve = await request(app)
      .post(`/api/v1/inventory/adjustments/${requestAdjustment.body.data.id}/approve`)
      .set(auth(finance.token));
    expect(approve.status).toBe(200);
    expect(approve.body.data.status).toBe('APPROVED');

    const approveAgain = await request(app)
      .post(`/api/v1/inventory/adjustments/${requestAdjustment.body.data.id}/approve`)
      .set(auth(finance.token));
    expect(approveAgain.status).toBe(409);

    const ledger = await request(app)
      .get(`/api/v1/inventory/ledger?itemId=${ids.steel}&transactionType=ADJUSTMENT`)
      .set(auth(warehouse.token));
    expect(ledger.status).toBe(200);
    const adjustmentRows = ledger.body.data.filter(
      (row: { referenceNumber: string }) => row.referenceNumber === requestAdjustment.body.data.adjustmentNumber,
    );
    expect(adjustmentRows).toHaveLength(1);
    expect(adjustmentRows[0].quantity).toBe(-100);
  });

  it('prevents negative stock at the database boundary', async () => {
    const warehouse = await login('warehouse');
    const finance = await login('finance');
    const adjustment = await request(app)
      .post('/api/v1/inventory/adjustments')
      .set(auth(warehouse.token))
      .send({
        itemId: ids.steel,
        warehouseId: ids.whRaw,
        batchId: ids.batchSteel,
        quantityDelta: -99999,
        reason: 'Invalid large write-off test',
      });
    expect(adjustment.status).toBe(201);
    const approve = await request(app)
      .post(`/api/v1/inventory/adjustments/${adjustment.body.data.id}/approve`)
      .set(auth(finance.token));
    expect(approve.status).toBe(409);
    expect(approve.body.error.details?.reason ?? approve.body.error.code).toBeTruthy();

    const list = await request(app)
      .get('/api/v1/inventory/adjustments?status=PENDING')
      .set(auth(finance.token));
    expect(list.body.data.some((row: { id: string }) => row.id === adjustment.body.data.id)).toBe(true);
  });

  it('converts BOM units correctly before reservation', async () => {
    const planner = await login('planner');
    const created = await request(app)
      .post('/api/v1/work-orders')
      .set(auth(planner.token))
      .send({
        itemId: ids.valve,
        plantId: ids.plant,
        warehouseId: ids.whRaw,
        plannedQty: 10,
      });
    expect(created.status).toBe(201);
    const requirements = await request(app)
      .get(`/api/v1/work-orders/${created.body.data.id}/requirements`)
      .set(auth(planner.token));
    expect(requirements.status).toBe(200);
    const bolt = requirements.body.data.requirements.find(
      (row: { itemId: string }) => row.itemId === ids.bolt,
    );
    expect(bolt.requiredQty).toBeCloseTo(40.4, 3);
    expect(bolt.uom).toBe('PCS');
    const steel = requirements.body.data.requirements.find(
      (row: { itemId: string }) => row.itemId === ids.steel,
    );
    expect(steel.requiredQty).toBeCloseTo(18.36, 3);
  });

  it('prevents concurrent over-allocation of limited materials', async () => {
    const planner = await login('planner');
    const workOrderIds: string[] = [];
    for (let index = 0; index < 2; index += 1) {
      const created = await request(app)
        .post('/api/v1/work-orders')
        .set(auth(planner.token))
        .send({
          itemId: ids.pump,
          plantId: ids.plant,
          warehouseId: ids.whRaw,
          plannedQty: 300,
        });
      expect(created.status).toBe(201);
      workOrderIds.push(created.body.data.id);
    }

    const results = await Promise.all(
      workOrderIds.map((id) =>
        request(app).post(`/api/v1/work-orders/${id}/release`).set(auth(planner.token)),
      ),
    );
    const statuses = results.map((result) => result.status).sort();
    expect(statuses).toEqual([200, 409]);
    const failedIndex = results.findIndex((result) => result.status === 409);
    const releasedIndex = results.findIndex((result) => result.status === 200);
    const failed = results[failedIndex]!;
    expect(failed.body.error.details.reason).toBe('MATERIAL_SHORTAGE');

    const releasedDetail = await request(app)
      .get(`/api/v1/work-orders/${workOrderIds[releasedIndex]}`)
      .set(auth(planner.token));
    expect(releasedDetail.body.data.reservations).toHaveLength(3);
    expect(
      releasedDetail.body.data.reservations.every(
        (reservation: { status: string }) => reservation.status === 'ACTIVE',
      ),
    ).toBe(true);

    const failedDetail = await request(app)
      .get(`/api/v1/work-orders/${workOrderIds[failedIndex]}`)
      .set(auth(planner.token));
    expect(failedDetail.body.data.status).toBe('DRAFT');
    expect(failedDetail.body.data.reservations).toHaveLength(0);
  });

  it('exposes batch traceability across receipt, production and dispatch', async () => {
    const warehouse = await login('warehouse');
    const trace = await request(app)
      .get(`/api/v1/inventory/traceability/${ids.batchFg}`)
      .set(auth(warehouse.token));
    expect(trace.status).toBe(200);
    expect(trace.body.data.batch.batchNumber).toBe('FG-TEST-001');
    expect(trace.body.data.dispatchedIn).toHaveLength(1);
    expect(trace.body.data.dispatchedIn[0].dispatchNumber).toBe('DSP-TEST-001');
  });

  it('rejects negative batch adjustments without a batch reference', async () => {
    const warehouse = await login('warehouse');
    const response = await request(app)
      .post('/api/v1/inventory/adjustments')
      .set(auth(warehouse.token))
      .send({
        itemId: ids.steel,
        warehouseId: ids.whRaw,
        quantityDelta: -1,
        reason: 'Missing batch reference test',
      });
    expect(response.status).toBe(422);
    expect(response.body.error.message).toContain('batch');
  });
});
