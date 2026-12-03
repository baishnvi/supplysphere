import { query } from './db';

export interface JobPayload {
  [key: string]: unknown;
}

interface HandlerContext {
  jobName: string;
}

type Handler = (payload: JobPayload, context: HandlerContext) => Promise<Record<string, unknown>>;

async function recalculateStockAlerts(payload: JobPayload): Promise<Record<string, unknown>> {
  const rows = await query<{
    item_id: string;
    sku: string;
    name: string;
    uom: string;
    available: string;
    reorder_point: string;
    safety_stock: string;
  }>(
    `SELECT i.id AS item_id, i.sku, i.name, i.uom,
            SUM(v.available)::text AS available,
            i.reorder_point::text AS reorder_point,
            i.safety_stock::text AS safety_stock
     FROM v_stock_available v
     JOIN items i ON i.id = v.item_id
     WHERE i.status = 'ACTIVE'
     GROUP BY i.id, i.sku, i.name, i.uom, i.reorder_point, i.safety_stock
     HAVING SUM(v.available) < i.reorder_point
     ORDER BY (i.reorder_point - SUM(v.available)) DESC
     LIMIT 200`,
  );

  return {
    checkedAt: new Date().toISOString(),
    source: payload.receiptId ? 'GOODS_RECEIPT' : 'SCHEDULED',
    lowStockItems: rows.rows.length,
    alerts: rows.rows.map((row) => ({
      itemId: row.item_id,
      sku: row.sku,
      name: row.name,
      uom: row.uom,
      available: Number(row.available),
      reorderPoint: Number(row.reorder_point),
      safetyStock: Number(row.safety_stock),
      deficit: Math.max(0, Number(row.reorder_point) - Number(row.available)),
    })),
  };
}

async function syncShippingProvider(payload: JobPayload): Promise<Record<string, unknown>> {
  const dispatchId = String(payload.dispatchId ?? '');
  if (!dispatchId) throw new Error('dispatchId is required');
  const result = await query<{
    id: string;
    dispatch_number: string;
    status: string;
    carrier: string | null;
    tracking_number: string | null;
  }>('SELECT id, dispatch_number, status, carrier, tracking_number FROM dispatches WHERE id = $1', [dispatchId]);
  const dispatch = result.rows[0];
  if (!dispatch) throw new Error(`Dispatch ${dispatchId} not found`);

  return {
    dispatchId: dispatch.id,
    dispatchNumber: dispatch.dispatch_number,
    status: dispatch.status,
    carrier: dispatch.carrier,
    trackingNumber: dispatch.tracking_number ?? payload.trackingNumber ?? null,
    reconciledAt: new Date().toISOString(),
  };
}

async function notifyMaterialReservation(payload: JobPayload): Promise<Record<string, unknown>> {
  const workOrderId = String(payload.workOrderId ?? '');
  if (!workOrderId) throw new Error('workOrderId is required');
  const result = await query<{
    wo_number: string;
    status: string;
    item_name: string;
    reserved_lines: string;
    reserved_qty: string;
  }>(
    `SELECT wo.wo_number, wo.status, i.name AS item_name,
            COUNT(r.id)::text AS reserved_lines,
            COALESCE(SUM(r.quantity), 0)::text AS reserved_qty
     FROM work_orders wo
     JOIN items i ON i.id = wo.item_id
     LEFT JOIN stock_reservations r ON r.work_order_id = wo.id AND r.status = 'ACTIVE'
     WHERE wo.id = $1
     GROUP BY wo.id, wo.wo_number, wo.status, i.name`,
    [workOrderId],
  );
  const row = result.rows[0];
  if (!row) throw new Error(`Work order ${workOrderId} not found`);

  return {
    workOrderId,
    workOrderNumber: row.wo_number,
    status: row.status,
    itemName: row.item_name,
    reservedLines: Number(row.reserved_lines),
    reservedQuantity: Number(row.reserved_qty),
    requirements: Array.isArray(payload.requirements) ? payload.requirements : [],
    notifiedAt: new Date().toISOString(),
  };
}

async function notifyQualityHold(payload: JobPayload): Promise<Record<string, unknown>> {
  const productionBatchId = String(payload.productionBatchId ?? payload.batchId ?? '');
  if (!productionBatchId) throw new Error('productionBatchId is required');
  const result = await query<{
    batch_number: string;
    qty_produced: string;
    batch_status: string;
    wo_number: string;
    item_name: string;
    sku: string;
  }>(
    `SELECT pb.batch_number, pb.qty_produced, pb.status AS batch_status,
            wo.wo_number, i.name AS item_name, i.sku
     FROM production_batches pb
     JOIN work_orders wo ON wo.id = pb.work_order_id
     JOIN items i ON i.id = pb.item_id
     WHERE pb.id = $1`,
    [productionBatchId],
  );
  const row = result.rows[0];
  if (!row) throw new Error(`Production batch ${productionBatchId} not found`);

  return {
    productionBatchId,
    workOrderId: payload.workOrderId ?? null,
    workOrderNumber: row.wo_number,
    batchNumber: row.batch_number,
    itemName: row.item_name,
    sku: row.sku,
    quantity: Number(row.qty_produced),
    batchStatus: row.batch_status,
    action: 'QUALITY_HOLD_NOTIFICATION',
    notifiedAt: new Date().toISOString(),
  };
}

async function notifyQualityResult(payload: JobPayload): Promise<Record<string, unknown>> {
  const inspectionId = String(payload.inspectionId ?? '');
  if (!inspectionId) throw new Error('inspectionId is required');
  const result = await query<{
    inspection_number: string;
    status: string;
    disposition: string;
    batch_number: string;
    batch_status: string;
    item_name: string;
    sku: string;
  }>(
    `SELECT qi.inspection_number, qi.status, qi.disposition,
            b.batch_number, b.status AS batch_status, i.name AS item_name, i.sku
     FROM quality_inspections qi
     JOIN batches b ON b.id = qi.batch_id
     JOIN items i ON i.id = b.item_id
     WHERE qi.id = $1`,
    [inspectionId],
  );
  const row = result.rows[0];
  if (!row) throw new Error(`Inspection ${inspectionId} not found`);

  return {
    inspectionId,
    inspectionNumber: row.inspection_number,
    status: row.status,
    disposition: row.disposition,
    batchNumber: row.batch_number,
    batchStatus: row.batch_status,
    itemName: row.item_name,
    sku: row.sku,
    action: row.disposition === 'RELEASE' ? 'BATCH_RELEASED' : 'BATCH_HELD',
    notifiedAt: new Date().toISOString(),
  };
}

export const handlers: Record<string, Handler> = {
  'recalculate-stock-alerts': recalculateStockAlerts,
  'sync-shipping-provider': syncShippingProvider,
  'notify-material-reservation': notifyMaterialReservation,
  'notify-quality-hold': notifyQualityHold,
  'notify-quality-result': notifyQualityResult,
};

export async function runJob(name: string, payload: JobPayload): Promise<Record<string, unknown>> {
  const handler = handlers[name];
  if (!handler) {
    throw new Error(`Unknown job type: ${name}`);
  }
  return handler(payload, { jobName: name });
}
