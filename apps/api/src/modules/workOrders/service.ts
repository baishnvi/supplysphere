import type { PoolClient } from 'pg';
import { query, withTransaction } from '../../db';
import { ConflictError, ValidationError } from '../../lib/errors';
import { documentNumber } from '../../lib/http';
import { computeRequirements, getActiveBom, type BomRequirement } from '../boms/service';

interface WorkOrderRow {
  id: string;
  wo_number: string;
  item_id: string;
  bom_id: string | null;
  plant_id: string;
  warehouse_id: string;
  planned_qty: string;
  produced_qty: string;
  status: string;
  created_by: string;
  scheduled_start: Date | null;
  scheduled_end: Date | null;
}

export interface IssueResult {
  itemId: string;
  batchId: string | null;
  batchNumber: string | null;
  quantity: number;
}

export async function releaseWorkOrder(
  client: PoolClient,
  workOrderId: string,
  actorId: string,
): Promise<{ workOrder: WorkOrderRow; alreadyReleased: boolean; requirements: BomRequirement[] }> {
  const result = await client.query<WorkOrderRow>('SELECT * FROM work_orders WHERE id = $1 FOR UPDATE', [
    workOrderId,
  ]);
  const wo = result.rows[0];
  if (!wo) throw new ConflictError('Work order not found');
  if (['RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED'].includes(wo.status)) {
    return { workOrder: wo, alreadyReleased: true, requirements: [] };
  }
  if (wo.status !== 'DRAFT') throw new ConflictError(`Cannot release a ${wo.status} work order`);

  const bom = await getActiveBom(client, wo.item_id);
  const requirements = await computeRequirements(client, bom, Number(wo.planned_qty));
  if (requirements.length === 0) throw new ConflictError('BOM has no requirements');

  const sorted = [...requirements].sort((a, b) => a.itemId.localeCompare(b.itemId));
  const shortages: Array<Record<string, unknown>> = [];
  for (const requirement of sorted) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `${requirement.itemId}:${wo.warehouse_id}`,
    ]);
    const availability = await client.query<{ available: string; on_hand: string }>(
      `SELECT COALESCE(available, 0) AS available, COALESCE(on_hand, 0) AS on_hand
       FROM v_stock_available WHERE item_id = $1 AND warehouse_id = $2`,
      [requirement.itemId, wo.warehouse_id],
    );
    const available = Number(availability.rows[0]?.available ?? 0);
    if (available < requirement.requiredQty) {
      shortages.push({
        itemId: requirement.itemId,
        sku: requirement.sku,
        name: requirement.name,
        required: requirement.requiredQty,
        available,
        shortage: requirement.requiredQty - available,
      });
    }
  }
  if (shortages.length > 0) {
    throw new ConflictError('Insufficient material availability to release work order', {
      reason: 'MATERIAL_SHORTAGE',
      shortages,
    });
  }

  for (const requirement of sorted) {
    await client.query(
      `INSERT INTO stock_reservations (work_order_id, item_id, warehouse_id, quantity, created_by)
       VALUES ($1,$2,$3,$4,$5)`,
      [workOrderId, requirement.itemId, wo.warehouse_id, requirement.requiredQty, actorId],
    );
  }

  const updated = await client.query<WorkOrderRow>(
    `UPDATE work_orders SET status = 'RELEASED', bom_id = $2, released_at = now()
     WHERE id = $1 RETURNING *`,
    [workOrderId, bom.id],
  );
  await client.query(
    `INSERT INTO work_order_events (work_order_id, status, note, actor_id)
     VALUES ($1, 'RELEASED', $2, $3)`,
    [workOrderId, `Materials reserved for ${requirements.length} components`, actorId],
  );
  return { workOrder: updated.rows[0]!, alreadyReleased: false, requirements };
}

export async function issueWorkOrderMaterials(
  client: PoolClient,
  workOrderId: string,
  actorId: string,
): Promise<{ workOrder: WorkOrderRow; alreadyIssued: boolean; issues: IssueResult[] }> {
  const result = await client.query<WorkOrderRow>('SELECT * FROM work_orders WHERE id = $1 FOR UPDATE', [
    workOrderId,
  ]);
  const wo = result.rows[0];
  if (!wo) throw new ConflictError('Work order not found');
  const existing = await client.query('SELECT 1 FROM work_order_material_issues WHERE work_order_id = $1 LIMIT 1', [
    workOrderId,
  ]);
  if (existing.rows[0]) {
    return { workOrder: wo, alreadyIssued: true, issues: [] };
  }
  if (!['RELEASED', 'IN_PROGRESS'].includes(wo.status)) {
    throw new ConflictError(`Cannot issue materials for a ${wo.status} work order`);
  }

  const reservations = await client.query<{
    id: string;
    item_id: string;
    quantity: string;
    warehouse_id: string;
  }>(`SELECT * FROM stock_reservations WHERE work_order_id = $1 AND status = 'ACTIVE' ORDER BY item_id`, [
    workOrderId,
  ]);
  if (reservations.rows.length === 0) throw new ConflictError('No active material reservations exist');

  const issues: IssueResult[] = [];
  for (const reservation of reservations.rows) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `${reservation.item_id}:${reservation.warehouse_id}`,
    ]);
    const required = Number(reservation.quantity);
    const issued = await consumeFromBatches(
      client,
      reservation.item_id,
      reservation.warehouse_id,
      required,
      actorId,
      workOrderId,
      wo.wo_number,
      reservation.id,
    );
    issues.push(...issued);
    await client.query(
      `UPDATE stock_reservations SET status = 'CONSUMED', consumed_at = now(), quantity = $2 WHERE id = $1`,
      [reservation.id, required],
    );
  }

  const updated = await client.query<WorkOrderRow>(
    `UPDATE work_orders
     SET status = CASE WHEN status = 'RELEASED' THEN 'IN_PROGRESS' ELSE status END,
         started_at = COALESCE(started_at, now())
     WHERE id = $1 RETURNING *`,
    [workOrderId],
  );
  await client.query(
    `INSERT INTO work_order_events (work_order_id, status, note, actor_id)
     VALUES ($1, $2, $3, $4)`,
    [workOrderId, updated.rows[0]!.status, `Issued ${issues.length} material lots`, actorId],
  );
  return { workOrder: updated.rows[0]!, alreadyIssued: false, issues };
}

export async function completeWorkOrder(
  client: PoolClient,
  workOrderId: string,
  producedQty: number,
  actorId: string,
): Promise<{ workOrder: WorkOrderRow; productionBatchId: string; alreadyCompleted: boolean }> {
  const result = await client.query<WorkOrderRow>('SELECT * FROM work_orders WHERE id = $1 FOR UPDATE', [
    workOrderId,
  ]);
  const wo = result.rows[0];
  if (!wo) throw new ConflictError('Work order not found');
  if (wo.status === 'COMPLETED') {
    const batch = await client.query<{ id: string }>('SELECT id FROM production_batches WHERE work_order_id = $1 LIMIT 1', [
      workOrderId,
    ]);
    if (!batch.rows[0]) throw new ConflictError('Completed work order has no production batch');
    return { workOrder: wo, productionBatchId: String(batch.rows[0].id), alreadyCompleted: true };
  }
  if (!['RELEASED', 'IN_PROGRESS'].includes(wo.status)) {
    throw new ConflictError(`Cannot complete a ${wo.status} work order`);
  }
  if (!Number.isFinite(producedQty) || producedQty <= 0) {
    throw new ValidationError('Produced quantity must be positive');
  }
  if (producedQty > Number(wo.planned_qty)) {
    throw new ValidationError('Produced quantity cannot exceed planned quantity');
  }

  const issueCount = await client.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM work_order_material_issues WHERE work_order_id = $1',
    [workOrderId],
  );
  if (Number(issueCount.rows[0]?.count ?? 0) === 0) {
    // Auto-issue exactly what the actual production volume requires.
    const bom = await getActiveBom(client, wo.item_id);
    const requirements = await computeRequirements(client, bom, producedQty);
    const reservations = await client.query<{ id: string; item_id: string; quantity: string; warehouse_id: string }>(
      `SELECT * FROM stock_reservations WHERE work_order_id = $1 AND status = 'ACTIVE' ORDER BY item_id`,
      [workOrderId],
    );
    for (const requirement of requirements.sort((a, b) => a.itemId.localeCompare(b.itemId))) {
      const reservation = reservations.rows.find((row) => row.item_id === requirement.itemId);
      if (!reservation) throw new ConflictError(`Missing material reservation for ${requirement.sku}`);
      const consumeQty = Math.min(requirement.requiredQty, Number(reservation.quantity));
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${reservation.item_id}:${reservation.warehouse_id}`,
      ]);
      await consumeFromBatches(
        client,
        reservation.item_id,
        reservation.warehouse_id,
        consumeQty,
        actorId,
        workOrderId,
        wo.wo_number,
        reservation.id,
      );
      await client.query(
        `UPDATE stock_reservations SET status = 'CONSUMED', consumed_at = now(), quantity = $2 WHERE id = $1`,
        [reservation.id, consumeQty],
      );
    }
    for (const reservation of reservations.rows) {
      if (!requirements.some((requirement) => requirement.itemId === reservation.item_id)) {
        await client.query(`UPDATE stock_reservations SET status = 'RELEASED' WHERE id = $1`, [
          reservation.id,
        ]);
      }
    }
  }

  const itemResult = await client.query<{ sku: string; name: string; standard_cost: string; requires_quality_check: boolean }>(
    'SELECT sku, name, standard_cost, requires_quality_check FROM items WHERE id = $1',
    [wo.item_id],
  );
  const item = itemResult.rows[0];
  if (!item) throw new ConflictError('Work order item no longer exists');

  const outputBatchNumber = documentNumber('FG');
  const batchResult = await client.query<{ id: string }>(
    `INSERT INTO batches (batch_number, item_id, status, source_type, source_id)
     VALUES ($1,$2,'QUALITY_HOLD','PRODUCTION',$3) RETURNING id`,
    [outputBatchNumber, wo.item_id, workOrderId],
  );
  const outputBatchId = String(batchResult.rows[0]!.id);

  await client.query(
    `INSERT INTO stock_ledger
      (item_id, warehouse_id, batch_id, transaction_type, quantity, unit_cost,
       reference_type, reference_id, reference_number, created_by, notes)
     VALUES ($1,$2,$3,'PRODUCTION_OUTPUT',$4,$5,'WORK_ORDER',$6,$7,$8,$9)`,
    [
      wo.item_id,
      wo.warehouse_id,
      outputBatchId,
      producedQty,
      Number(item.standard_cost),
      workOrderId,
      wo.wo_number,
      actorId,
      `Output receipt for ${wo.wo_number}`,
    ],
  );

  const productionBatchResult = await client.query<{ id: string }>(
    `INSERT INTO production_batches
      (batch_id, batch_number, work_order_id, item_id, warehouse_id, qty_produced, status)
     VALUES ($1,$2,$3,$4,$5,$6,'QUALITY_HOLD') RETURNING id`,
    [outputBatchId, outputBatchNumber, workOrderId, wo.item_id, wo.warehouse_id, producedQty],
  );
  const productionBatchId = String(productionBatchResult.rows[0]!.id);

  const issues = await client.query<{ item_id: string; batch_id: string | null; quantity: string }>(
    `SELECT item_id, batch_id, SUM(quantity) AS quantity FROM work_order_material_issues
     WHERE work_order_id = $1 AND batch_id IS NOT NULL GROUP BY item_id, batch_id`,
    [workOrderId],
  );
  for (const issue of issues.rows) {
    await client.query(
      `INSERT INTO production_batch_materials (production_batch_id, item_id, batch_id, quantity)
       SELECT $1, $2, $3, $4
       WHERE NOT EXISTS (
         SELECT 1 FROM production_batch_materials
         WHERE production_batch_id = $1 AND batch_id = $3
       )`,
      [productionBatchId, issue.item_id, issue.batch_id, issue.quantity],
    );
  }

  await client.query(
    `INSERT INTO quality_inspections
      (inspection_number, reference_type, reference_id, batch_id, status, disposition, checklist, created_by)
     VALUES ($1, 'PRODUCTION_BATCH', $2, $3, 'PENDING', 'HOLD', $4, $5)`,
    [
      documentNumber('QI'),
      productionBatchId,
      outputBatchId,
      JSON.stringify({
        finishedGood: true,
        defaultChecklist: ['visual', 'dimensions', 'functional', 'packaging'],
        batchNumber: outputBatchNumber,
      }),
      actorId,
    ],
  );

  const updated = await client.query<WorkOrderRow>(
    `UPDATE work_orders SET status = 'COMPLETED', produced_qty = $2, completed_at = now()
     WHERE id = $1 RETURNING *`,
    [workOrderId, producedQty],
  );
  await client.query(
    `INSERT INTO work_order_events (work_order_id, status, note, actor_id)
     VALUES ($1, 'COMPLETED', $2, $3)`,
    [workOrderId, `Produced ${producedQty} ${item.sku}; output batch ${outputBatchNumber} on quality hold`, actorId],
  );
  return { workOrder: updated.rows[0]!, productionBatchId, alreadyCompleted: false };
}

async function consumeFromBatches(
  client: PoolClient,
  itemId: string,
  warehouseId: string,
  requiredQty: number,
  actorId: string,
  workOrderId: string,
  woNumber: string,
  reservationId: string,
): Promise<IssueResult[]> {
  const batches = await client.query<{ id: string; batch_number: string; quantity: string }>(
    `SELECT b.id, b.batch_number, COALESCE(SUM(sl.quantity), 0) AS quantity
     FROM batches b
     LEFT JOIN stock_ledger sl ON sl.batch_id = b.id AND sl.warehouse_id = $2
     WHERE b.item_id = $1 AND b.status IN ('AVAILABLE', 'RELEASED')
     GROUP BY b.id, b.batch_number
     HAVING COALESCE(SUM(sl.quantity), 0) > 0
     ORDER BY b.expiry_date NULLS LAST, b.created_at ASC`,
    [itemId, warehouseId],
  );
  let remaining = requiredQty;
  const issues: IssueResult[] = [];
  for (const batch of batches.rows) {
    if (remaining <= 0.000001) break;
    const available = Number(batch.quantity);
    const take = Math.min(available, remaining);
    if (take <= 0.000001) continue;
    await client.query(
      `INSERT INTO stock_ledger
        (item_id, warehouse_id, batch_id, transaction_type, quantity, unit_cost,
         reference_type, reference_id, reference_number, created_by, notes)
       VALUES ($1,$2,$3,'PRODUCTION_ISSUE',$4,0,'WORK_ORDER',$5,$6,$7,$8)`,
      [
        itemId,
        warehouseId,
        batch.id,
        -take,
        workOrderId,
        woNumber,
        actorId,
        `Material issue for ${woNumber}`,
      ],
    );
    await client.query(
      `INSERT INTO work_order_material_issues
        (work_order_id, reservation_id, item_id, warehouse_id, batch_id, quantity, issued_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [workOrderId, reservationId, itemId, warehouseId, batch.id, take, actorId],
    );
    issues.push({ itemId, batchId: batch.id, batchNumber: batch.batch_number, quantity: take });
    remaining -= take;
  }
  if (remaining > 0.000001) {
    throw new ConflictError('Insufficient batch-level stock to issue materials', {
      itemId,
      warehouseId,
      shortfall: remaining,
    });
  }
  return issues;
}

export async function getWorkOrderDetail(workOrderId: string): Promise<Record<string, unknown> | null> {
  const result = await query(
    `SELECT wo.*, i.sku, i.name AS item_name, i.uom, i.requires_quality_check,
            b.version AS bom_version, p.name AS plant_name, w.name AS warehouse_name,
            u.full_name AS created_by_name
     FROM work_orders wo
     JOIN items i ON i.id = wo.item_id
     LEFT JOIN boms b ON b.id = wo.bom_id
     JOIN plants p ON p.id = wo.plant_id
     JOIN warehouses w ON w.id = wo.warehouse_id
     JOIN users u ON u.id = wo.created_by
     WHERE wo.id = $1`,
    [workOrderId],
  );
  const wo = result.rows[0];
  if (!wo) return null;
  const [reservations, issues, events, productionBatches, inspections] = await Promise.all([
    query(
      `SELECT r.*, i.sku, i.name AS item_name, i.uom,
              (SELECT COALESCE(SUM(sl.quantity),0) FROM stock_ledger sl
               WHERE sl.item_id = r.item_id AND sl.warehouse_id = r.warehouse_id) AS on_hand
       FROM stock_reservations r JOIN items i ON i.id = r.item_id
       WHERE r.work_order_id = $1 ORDER BY i.name`,
      [workOrderId],
    ),
    query(
      `SELECT wi.*, i.sku, i.name AS item_name, i.uom, b.batch_number
       FROM work_order_material_issues wi
       JOIN items i ON i.id = wi.item_id
       LEFT JOIN batches b ON b.id = wi.batch_id
       WHERE wi.work_order_id = $1 ORDER BY wi.created_at`,
      [workOrderId],
    ),
    query(
      `SELECT e.*, u.full_name AS actor_name FROM work_order_events e
       LEFT JOIN users u ON u.id = e.actor_id
       WHERE e.work_order_id = $1 ORDER BY e.created_at`,
      [workOrderId],
    ),
    query(
      `SELECT pb.*, b.status AS batch_status, b.batch_number AS lot_number
       FROM production_batches pb JOIN batches b ON b.id = pb.batch_id
       WHERE pb.work_order_id = $1 ORDER BY pb.created_at DESC`,
      [workOrderId],
    ),
    query(
      `SELECT qi.* FROM quality_inspections qi
       JOIN production_batches pb ON pb.id = qi.reference_id AND qi.reference_type = 'PRODUCTION_BATCH'
       WHERE pb.work_order_id = $1 ORDER BY qi.created_at DESC`,
      [workOrderId],
    ),
  ]);

  return {
    id: wo.id,
    woNumber: wo.wo_number,
    itemId: wo.item_id,
    sku: wo.sku,
    itemName: wo.item_name,
    uom: wo.uom,
    bomId: wo.bom_id,
    bomVersion: wo.bom_version,
    plantId: wo.plant_id,
    plantName: wo.plant_name,
    warehouseId: wo.warehouse_id,
    warehouseName: wo.warehouse_name,
    plannedQty: Number(wo.planned_qty),
    producedQty: Number(wo.produced_qty),
    status: wo.status,
    scheduledStart: wo.scheduled_start,
    scheduledEnd: wo.scheduled_end,
    holdReason: wo.hold_reason,
    createdBy: wo.created_by,
    createdByName: wo.created_by_name,
    releasedAt: wo.released_at,
    startedAt: wo.started_at,
    completedAt: wo.completed_at,
    createdAt: wo.created_at,
    updatedAt: wo.updated_at,
    reservations: reservations.rows.map((row) => ({
      id: row.id,
      itemId: row.item_id,
      sku: row.sku,
      itemName: row.item_name,
      uom: row.uom,
      quantity: Number(row.quantity),
      status: row.status,
      onHand: Number(row.on_hand),
      createdAt: row.created_at,
    })),
    issues: issues.rows.map((row) => ({
      id: row.id,
      itemId: row.item_id,
      sku: row.sku,
      itemName: row.item_name,
      uom: row.uom,
      batchId: row.batch_id,
      batchNumber: row.batch_number,
      quantity: Number(row.quantity),
      createdAt: row.created_at,
    })),
    events: events.rows.map((row) => ({
      id: row.id,
      status: row.status,
      note: row.note,
      actorName: row.actor_name,
      createdAt: row.created_at,
    })),
    productionBatches: productionBatches.rows.map((row) => ({
      id: row.id,
      batchId: row.batch_id,
      batchNumber: row.batch_number,
      qtyProduced: Number(row.qty_produced),
      status: row.status,
      productionDate: row.production_date,
    })),
    inspections: inspections.rows.map((row) => ({
      id: row.id,
      inspectionNumber: row.inspection_number,
      status: row.status,
      disposition: row.disposition,
      inspectedAt: row.inspected_at,
      createdAt: row.created_at,
    })),
  };
}

export async function withWorkOrderTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(fn);
}
