import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../src/app';
import { pool, query } from '../src/db';

export const ids = {
  plant: '11111111-1111-4111-8111-111111111111',
  whRaw: '22222222-2222-4222-8222-222222222221',
  whFg: '22222222-2222-4222-8222-222222222222',
  binRaw: '23232323-2323-4232-8232-232323232321',
  binFg: '23232323-2323-4232-8232-232323232322',
  supplier1: '33333333-3333-4333-8333-333333333331',
  supplier2: '33333333-3333-4333-8333-333333333332',
  admin: '44444444-4444-4444-8444-444444444441',
  procurement: '44444444-4444-4444-8444-444444444442',
  supplierUser: '44444444-4444-4444-8444-444444444443',
  warehouse: '44444444-4444-4444-8444-444444444444',
  planner: '44444444-4444-4444-8444-444444444445',
  quality: '44444444-4444-4444-8444-444444444446',
  finance: '44444444-4444-4444-8444-444444444447',
  steel: '77777777-7777-4777-8777-777777777771',
  alum: '77777777-7777-4777-8777-777777777772',
  bolt: '77777777-7777-4777-8777-777777777773',
  box: '77777777-7777-4777-8777-777777777774',
  pump: '77777777-7777-4777-8777-777777777775',
  valve: '77777777-7777-4777-8777-777777777776',
  bomPump: '88888888-8888-4888-8888-888888888881',
  bomValve: '88888888-8888-4888-8888-888888888882',
  batchSteel: '99999999-9999-4999-8999-999999999991',
  batchBolt: '99999999-9999-4999-8999-999999999992',
  batchBox: '99999999-9999-4999-8999-999999999993',
  batchFg: '99999999-9999-4999-8999-999999999994',
  pbFg: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
  dispatchShipped: 'ffffffff-ffff-4fff-8fff-fffffffffff2',
};

export const app = createApp();
export const PASSWORD = 'Password123!';

export async function ensureSchema(): Promise<void> {
  const exists = await query<{ exists: boolean }>(
    `SELECT to_regclass('public.users') IS NOT NULL AS exists`,
  );
  if (exists.rows[0]?.exists) return;
  const sql = fs.readFileSync(path.resolve(__dirname, '../migrations/001_init.sql'), 'utf8');
  await pool.query(sql);
}

export async function resetDatabase(): Promise<void> {
  await ensureSchema();
  const tables = await query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`,
  );
  if (tables.rows.length === 0) return;
  const list = tables.rows.map((row) => `"${row.tablename}"`).join(', ');
  await pool.query(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

export async function seedBase(): Promise<void> {
  const hash = await bcrypt.hash(PASSWORD, 4);
  await query(`INSERT INTO plants (id, code, name) VALUES ($1,'TEST','Test Plant')`, [ids.plant]);
  await query(
    `INSERT INTO warehouses (id, plant_id, code, name) VALUES
      ($1,$3,'WH-RAW','Raw Store'), ($2,$3,'WH-FG','Finished Store')`,
    [ids.whRaw, ids.whFg, ids.plant],
  );
  await query(
    `INSERT INTO bins (id, warehouse_id, code, name) VALUES
      ($1,$3,'A-01','Raw Bin'), ($2,$4,'FG-01','FG Bin')`,
    [ids.binRaw, ids.binFg, ids.whRaw, ids.whFg],
  );
  await query(
    `INSERT INTO suppliers (id, code, name, email, status, lead_time_days, rating) VALUES
      ($1,'SUP-1','Supplier One','one@example.com','ACTIVE',7,4.5),
      ($2,'SUP-2','Supplier Two','two@example.com','ACTIVE',10,3.9)`,
    [ids.supplier1, ids.supplier2],
  );
  const users: Array<[string, string, string, string, string | null, string | null, string | null, number]> = [
    [ids.admin, 'admin@test.local', 'Admin User', 'ADMIN', ids.plant, ids.whFg, null, 1_000_000],
    [ids.procurement, 'procurement@test.local', 'Procurement User', 'PROCUREMENT_OFFICER', ids.plant, null, null, 25_000],
    [ids.supplierUser, 'supplier@test.local', 'Supplier User', 'SUPPLIER', null, null, ids.supplier1, 0],
    [ids.warehouse, 'warehouse@test.local', 'Warehouse User', 'WAREHOUSE_OPERATOR', ids.plant, ids.whRaw, null, 0],
    [ids.planner, 'planner@test.local', 'Planner User', 'PRODUCTION_PLANNER', ids.plant, ids.whFg, null, 0],
    [ids.quality, 'quality@test.local', 'Quality User', 'QUALITY_INSPECTOR', ids.plant, null, null, 0],
    [ids.finance, 'finance@test.local', 'Finance User', 'FINANCE_OFFICER', ids.plant, null, null, 250_000],
  ];
  for (const user of users) {
    await query(
      `INSERT INTO users (id, email, full_name, role, plant_id, warehouse_id, supplier_id, approval_limit, password_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [...user, hash],
    );
  }
  const items: Array<[string, string, string, string, string, string, string, number, number, number, boolean, boolean]> = [
    [ids.steel, 'RM-STEEL', 'STEEL-001', 'Steel Sheet', 'RAW_MATERIAL', 'KG', 'Metals', 5, 200, 100, true, false],
    [ids.alum, 'RM-ALUM', 'ALUM-001', 'Aluminium Bar', 'RAW_MATERIAL', 'KG', 'Metals', 8, 100, 50, true, true],
    [ids.bolt, 'COMP-BOLT', 'BOLT-001', 'M8 Bolt', 'COMPONENT', 'PCS', 'Fasteners', 1, 1000, 500, true, false],
    [ids.box, 'PKG-BOX', 'BOX-001', 'Carton', 'CONSUMABLE', 'PCS', 'Packaging', 2, 100, 50, true, false],
    [ids.pump, 'FG-PUMP', 'PUMP-001', 'Centrifugal Pump', 'FINISHED_GOOD', 'PCS', 'Pumps', 450, 10, 5, true, true],
    [ids.valve, 'FG-VALVE', 'VALVE-001', 'Gate Valve', 'FINISHED_GOOD', 'PCS', 'Valves', 320, 8, 4, true, true],
  ];
  for (const item of items) {
    await query(
      `INSERT INTO items
        (id, sku, barcode, name, item_type, uom, category, standard_cost, reorder_point,
         safety_stock, is_batch_tracked, requires_quality_check)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      item,
    );
  }
  await query(
    `INSERT INTO item_unit_conversions (item_id, from_uom, to_uom, factor) VALUES ($1,'BOX','PCS',100)`,
    [ids.bolt],
  );
  await query(
    `INSERT INTO boms (id, item_id, version, status, output_qty, output_uom, created_by) VALUES
      ($1,$3,1,'ACTIVE',1,'PCS',$5), ($2,$4,1,'ACTIVE',1,'PCS',$5)`,
    [ids.bomPump, ids.bomValve, ids.pump, ids.valve, ids.planner],
  );
  const bomLines: Array<[string, string, number, string, number]> = [
    [ids.bomPump, ids.steel, 2.5, 'KG', 2],
    [ids.bomPump, ids.bolt, 0.08, 'BOX', 1],
    [ids.bomPump, ids.box, 1, 'PCS', 0],
    [ids.bomValve, ids.steel, 1.8, 'KG', 2],
    [ids.bomValve, ids.bolt, 0.04, 'BOX', 1],
    [ids.bomValve, ids.box, 1, 'PCS', 0],
  ];
  for (const line of bomLines) {
    await query(
      `INSERT INTO bom_lines (bom_id, component_item_id, quantity_per, uom, scrap_percent)
       VALUES ($1,$2,$3,$4,$5)`,
      line,
    );
  }
  const opening: Array<[string, string, string, number]> = [
    [ids.batchSteel, 'B-STEEL', ids.steel, 1000],
    [ids.batchBolt, 'B-BOLT', ids.bolt, 5000],
    [ids.batchBox, 'B-BOX', ids.box, 500],
  ];
  for (const [batchId, batchNumber, itemId, qty] of opening) {
    await query(
      `INSERT INTO batches (id, batch_number, item_id, status, source_type)
       VALUES ($1,$2,$3,'AVAILABLE','ADJUSTMENT')`,
      [batchId, batchNumber, itemId],
    );
    await query(
      `INSERT INTO stock_ledger
        (item_id, warehouse_id, bin_id, batch_id, transaction_type, quantity, unit_cost,
         reference_type, reference_number, created_by)
       VALUES ($1,$2,$3,$4,'ADJUSTMENT',$5,0,'SEED','OPENING',$6)`,
      [itemId, ids.whRaw, ids.binRaw, batchId, qty, ids.warehouse],
    );
  }
  // Released finished goods lot and a shipped dispatch for webhook/dashboard tests.
  await query(
    `INSERT INTO work_orders
      (id, wo_number, item_id, bom_id, plant_id, warehouse_id, planned_qty, produced_qty,
       status, created_by, completed_at)
     VALUES (gen_random_uuid(),'WO-TEST-FG',$1,$2,$3,$4,20,20,'COMPLETED',$5,now())`,
    [ids.pump, ids.bomPump, ids.plant, ids.whFg, ids.planner],
  );
  const wo = await query<{ id: string }>(`SELECT id FROM work_orders WHERE wo_number = 'WO-TEST-FG'`);
  await query(
    `INSERT INTO batches (id, batch_number, item_id, status, source_type, source_id)
     VALUES ($1,'FG-TEST-001',$2,'RELEASED','PRODUCTION',$3)`,
    [ids.batchFg, ids.pump, wo.rows[0]!.id],
  );
  await query(
    `INSERT INTO stock_ledger
      (item_id, warehouse_id, bin_id, batch_id, transaction_type, quantity, unit_cost,
       reference_type, reference_number, created_by)
     VALUES ($1,$2,$3,$4,'PRODUCTION_OUTPUT',20,450,'SEED','FG-TEST-001',$5)`,
    [ids.pump, ids.whFg, ids.binFg, ids.batchFg, ids.planner],
  );
  await query(
    `INSERT INTO production_batches (id, batch_id, batch_number, work_order_id, item_id, warehouse_id, qty_produced, status)
     VALUES ($1,$2,'FG-TEST-001',$3,$4,$5,20,'RELEASED')`,
    [ids.pbFg, ids.batchFg, wo.rows[0]!.id, ids.pump, ids.whFg],
  );
  await query(
    `INSERT INTO dispatches
      (id, dispatch_number, warehouse_id, customer_name, status, carrier, tracking_number, shipped_at, created_by)
     VALUES ($1,'DSP-TEST-001',$2,'Test Customer','SHIPPED','TestCarrier','TRK-TEST-1',now(),$3)`,
    [ids.dispatchShipped, ids.whFg, ids.warehouse],
  );
  await query(
    `INSERT INTO dispatch_lines (dispatch_id, item_id, batch_id, quantity)
     VALUES ($1,$2,$3,1)`,
    [ids.dispatchShipped, ids.pump, ids.batchFg],
  );
}

const roleEmails: Record<string, string> = {
  admin: 'admin@test.local',
  procurement: 'procurement@test.local',
  supplier: 'supplier@test.local',
  warehouse: 'warehouse@test.local',
  planner: 'planner@test.local',
  quality: 'quality@test.local',
  finance: 'finance@test.local',
};

export async function login(role: keyof typeof roleEmails): Promise<{ token: string; agent: request.Agent }> {
  const agent = request.agent(app);
  const response = await agent
    .post('/api/v1/auth/login')
    .send({ email: roleEmails[role], password: PASSWORD });
  if (response.status !== 200) {
    throw new Error(`Login failed for ${role}: ${JSON.stringify(response.body)}`);
  }
  return { token: response.body.data.accessToken, agent };
}

export function auth(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

export async function createPurchaseOrder(
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; poNumber: string; lines: Array<{ id: string; itemId: string }> }> {
  const response = await request(app)
    .post('/api/v1/purchase-orders')
    .set(auth(token))
    .send({
      supplierId: ids.supplier1,
      plantId: ids.plant,
      warehouseId: ids.whRaw,
      lines: [
        { itemId: ids.steel, orderedQty: 100, uom: 'KG', unitPrice: 5 },
        { itemId: ids.bolt, orderedQty: 100, uom: 'PCS', unitPrice: 2 },
      ],
      ...overrides,
    });
  if (response.status !== 201) {
    throw new Error(`PO creation failed: ${JSON.stringify(response.body)}`);
  }
  const detail = await request(app)
    .get(`/api/v1/purchase-orders/${response.body.data.id}`)
    .set(auth(token));
  return {
    id: response.body.data.id,
    poNumber: response.body.data.poNumber,
    lines: detail.body.data.lines,
  };
}
