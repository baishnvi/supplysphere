import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  app,
  auth,
  createPurchaseOrder,
  ids,
  login,
  resetDatabase,
  seedBase,
} from './helpers';

beforeEach(async () => {
  await resetDatabase();
  await seedBase();
});

async function approvedPurchaseOrder(): Promise<{ id: string; poNumber: string; lines: Array<{ id: string; itemId: string }> }> {
  const procurement = await login('procurement');
  const finance = await login('finance');
  const po = await createPurchaseOrder(procurement.token);
  await request(app).post(`/api/v1/purchase-orders/${po.id}/submit`).set(auth(procurement.token)).expect(200);
  await request(app).post(`/api/v1/purchase-orders/${po.id}/approve`).set(auth(finance.token)).expect(200);
  return po;
}

describe('procurement workflow', () => {
  it('creates, submits and approves a purchase order with separation of duties', async () => {
    const procurement = await login('procurement');
    const finance = await login('finance');
    const po = await createPurchaseOrder(procurement.token);
    expect(po.poNumber).toMatch(/^PO-/);
    expect(po.lines).toHaveLength(2);

    const approveSelf = await request(app)
      .post(`/api/v1/purchase-orders/${po.id}/approve`)
      .set(auth(procurement.token));
    expect(approveSelf.status).toBe(409); // still DRAFT
    await request(app).post(`/api/v1/purchase-orders/${po.id}/submit`).set(auth(procurement.token)).expect(200);
    const selfApproval = await request(app)
      .post(`/api/v1/purchase-orders/${po.id}/approve`)
      .set(auth(procurement.token));
    expect(selfApproval.status).toBe(403);
    expect(selfApproval.body.error.message).toContain('Separation of duties');

    const approved = await request(app)
      .post(`/api/v1/purchase-orders/${po.id}/approve`)
      .set(auth(finance.token));
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('APPROVED');
    expect(approved.body.data.approvedByName).toBe('Finance User');
  });

  it('enforces approval limits and prevents invalid state transitions', async () => {
    const procurement = await login('procurement');
    const finance = await login('finance');
    const admin = await login('admin');
    const po = await createPurchaseOrder(procurement.token, {
      lines: [{ itemId: ids.steel, orderedQty: 60000, uom: 'KG', unitPrice: 5 }],
    });
    await request(app).post(`/api/v1/purchase-orders/${po.id}/submit`).set(auth(procurement.token)).expect(200);

    const overLimit = await request(app)
      .post(`/api/v1/purchase-orders/${po.id}/approve`)
      .set(auth(finance.token));
    expect(overLimit.status).toBe(403);
    expect(overLimit.body.error.message).toContain('approval limit');

    const approvedByAdmin = await request(app)
      .post(`/api/v1/purchase-orders/${po.id}/approve`)
      .set(auth(admin.token));
    expect(approvedByAdmin.status).toBe(200);

    const secondApproval = await request(app)
      .post(`/api/v1/purchase-orders/${po.id}/approve`)
      .set(auth(admin.token));
    expect(secondApproval.status).toBe(409);
  });

  it('receives goods, updates stock and is idempotent on retry', async () => {
    const warehouse = await login('warehouse');
    const po = await approvedPurchaseOrder();
    const payload = {
      poId: po.id,
      warehouseId: ids.whRaw,
      idempotencyKey: 'receipt-idempotency-001',
      lines: [
        {
          poLineId: po.lines.find((line) => line.itemId === ids.steel)!.id,
          quantity: 100,
          uom: 'KG',
          unitCost: 5,
          batchNumber: 'B-RECEIPT-STEEL',
        },
        {
          poLineId: po.lines.find((line) => line.itemId === ids.bolt)!.id,
          quantity: 100,
          uom: 'PCS',
          unitCost: 2,
          batchNumber: 'B-RECEIPT-BOLT',
        },
      ],
    };
    const created = await request(app)
      .post('/api/v1/goods-receipts')
      .set(auth(warehouse.token))
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe('DRAFT');

    const posted = await request(app)
      .post(`/api/v1/goods-receipts/${created.body.data.id}/post`)
      .set(auth(warehouse.token));
    expect(posted.status).toBe(200);
    expect(posted.body.data.status).toBe('POSTED');
    expect(posted.body.data.lines).toHaveLength(2);

    const replayPost = await request(app)
      .post(`/api/v1/goods-receipts/${created.body.data.id}/post`)
      .set(auth(warehouse.token));
    expect(replayPost.status).toBe(200);
    expect(replayPost.body.meta.alreadyPosted).toBe(true);

    const replayCreate = await request(app)
      .post('/api/v1/goods-receipts')
      .set(auth(warehouse.token))
      .send(payload);
    expect(replayCreate.status).toBe(200);
    expect(replayCreate.body.meta.idempotentReplay).toBe(true);
    expect(replayCreate.body.data.id).toBe(created.body.data.id);

    const poDetail = await request(app)
      .get(`/api/v1/purchase-orders/${po.id}`)
      .set(auth(warehouse.token));
    expect(poDetail.body.data.status).toBe('RECEIVED');
    expect(poDetail.body.data.lines.every((line: { receivedQty: number }) => line.receivedQty > 0)).toBe(true);

    const ledger = await request(app)
      .get(`/api/v1/inventory/ledger?itemId=${ids.steel}`)
      .set(auth(warehouse.token));
    expect(ledger.status).toBe(200);
    expect(
      ledger.body.data.some(
        (row: { transactionType: string; referenceNumber: string }) =>
          row.transactionType === 'PURCHASE_RECEIPT' && row.referenceNumber === created.body.data.receiptNumber,
      ),
    ).toBe(true);
  });

  it('rejects over-receipt beyond the allowed tolerance and rolls back', async () => {
    const warehouse = await login('warehouse');
    const po = await approvedPurchaseOrder();
    const steelLine = po.lines.find((line) => line.itemId === ids.steel)!;
    const created = await request(app)
      .post('/api/v1/goods-receipts')
      .set(auth(warehouse.token))
      .send({
        poId: po.id,
        warehouseId: ids.whRaw,
        lines: [{ poLineId: steelLine.id, quantity: 200, uom: 'KG', unitCost: 5, batchNumber: 'B-OVER' }],
      });
    expect(created.status).toBe(201);
    const posted = await request(app)
      .post(`/api/v1/goods-receipts/${created.body.data.id}/post`)
      .set(auth(warehouse.token));
    expect(posted.status).toBe(409);
    expect(posted.body.error.message).toContain('exceeds ordered quantity');

    const detail = await request(app)
      .get(`/api/v1/goods-receipts/${created.body.data.id}`)
      .set(auth(warehouse.token));
    expect(detail.body.data.status).toBe('DRAFT');
  });

  it('supports supplier acknowledgement and isolates supplier portal data', async () => {
    const supplier = await login('supplier');
    const po = await approvedPurchaseOrder();
    const acknowledge = await request(app)
      .post(`/api/v1/purchase-orders/${po.id}/acknowledge`)
      .set(auth(supplier.token));
    expect(acknowledge.status).toBe(200);
    expect(acknowledge.body.data.acknowledgedAt).toBeTruthy();

    const otherSupplierPo = await request(app)
      .post('/api/v1/purchase-orders')
      .set(auth((await login('procurement')).token))
      .send({
        supplierId: ids.supplier2,
        plantId: ids.plant,
        lines: [{ itemId: ids.alum, orderedQty: 10, uom: 'KG', unitPrice: 8 }],
      });
    expect(otherSupplierPo.status).toBe(201);
    const forbidden = await request(app)
      .get(`/api/v1/purchase-orders/${otherSupplierPo.body.data.id}`)
      .set(auth(supplier.token));
    expect(forbidden.status).toBe(403);
  });

  it('validates duplicate item lines and missing references', async () => {
    const procurement = await login('procurement');
    const duplicate = await request(app)
      .post('/api/v1/purchase-orders')
      .set(auth(procurement.token))
      .send({
        supplierId: ids.supplier1,
        lines: [
          { itemId: ids.steel, orderedQty: 10, uom: 'KG', unitPrice: 5 },
          { itemId: ids.steel, orderedQty: 5, uom: 'KG', unitPrice: 5 },
        ],
      });
    expect(duplicate.status).toBe(422);
    expect(duplicate.body.error.code).toBe('VALIDATION_ERROR');
  });
});
