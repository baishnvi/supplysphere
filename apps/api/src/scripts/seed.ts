import bcrypt from 'bcryptjs';
import { pool, withTransaction } from '../db';
import { logger } from '../lib/logger';
import { releaseWorkOrder } from '../modules/workOrders/service';

const PLANT = '11111111-1111-4111-8111-111111111111';
const WH_RAW = '22222222-2222-4222-8222-222222222221';
const WH_FG = '22222222-2222-4222-8222-222222222222';
const BIN_STEEL = '23232323-2323-4232-8232-232323232321';
const BIN_ALUM = '23232323-2323-4232-8232-232323232322';
const BIN_BOLT = '23232323-2323-4232-8232-232323232323';
const BIN_FG = '23232323-2323-4232-8232-232323232324';
const SUP1 = '33333333-3333-4333-8333-333333333331';
const SUP2 = '33333333-3333-4333-8333-333333333332';
const SUP3 = '33333333-3333-4333-8333-333333333333';
const ADMIN = '44444444-4444-4444-8444-444444444441';
const PROCUREMENT = '44444444-4444-4444-8444-444444444442';
const SUPPLIER_USER = '44444444-4444-4444-8444-444444444443';
const WAREHOUSE = '44444444-4444-4444-8444-444444444444';
const PLANNER = '44444444-4444-4444-8444-444444444445';
const QUALITY = '44444444-4444-4444-8444-444444444446';
const FINANCE = '44444444-4444-4444-8444-444444444447';
const ITEM_STEEL = '77777777-7777-4777-8777-777777777771';
const ITEM_ALUM = '77777777-7777-4777-8777-777777777772';
const ITEM_BOLT = '77777777-7777-4777-8777-777777777773';
const ITEM_BOX = '77777777-7777-4777-8777-777777777774';
const ITEM_PUMP = '77777777-7777-4777-8777-777777777775';
const ITEM_VALVE = '77777777-7777-4777-8777-777777777776';
const BOM_PUMP = '88888888-8888-4888-8888-888888888881';
const BOM_VALVE = '88888888-8888-4888-8888-888888888882';
const BATCH_STEEL = '99999999-9999-4999-8999-999999999991';
const BATCH_ALUM = '99999999-9999-4999-8999-999999999992';
const BATCH_BOLT = '99999999-9999-4999-8999-999999999993';
const BATCH_BOX = '99999999-9999-4999-8999-999999999994';
const BATCH_ALUM_QH = '99999999-9999-4999-8999-999999999995';
const BATCH_FG = '99999999-9999-4999-8999-999999999996';
const PO_PENDING = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const PO_APPROVED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const PO_LINE_PENDING_STEEL = 'abababab-abab-4bab-8bab-abababababa1';
const PO_LINE_PENDING_BOLT = 'abababab-abab-4bab-8bab-abababababa2';
const PO_LINE_APPROVED_ALUM = 'abababab-abab-4bab-8bab-abababababa3';
const RECEIPT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const RECEIPT_LINE = 'bcbcbcbc-bcbc-4bcb-8bcb-bcbcbcbcbcb1';
const QC_PENDING = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const QC_PASSED = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
const WO_COMPLETED = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
const WO_RELEASED = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';
const WO_DRAFT = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3';
const PB_COMPLETED = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
const DISPATCH = 'ffffffff-ffff-4fff-8fff-fffffffffff1';

async function seed(): Promise<void> {
  const password = process.env.SEED_USER_PASSWORD ?? 'Password123!';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? password;
  const hash = await bcrypt.hash(password, 12);
  const adminHash = adminPassword === password ? hash : await bcrypt.hash(adminPassword, 12);

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO plants (id, code, name, timezone) VALUES ($1,'PLANT-PUNE','Pune Manufacturing Plant','Asia/Kolkata')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [PLANT],
    );
    await client.query(
      `INSERT INTO warehouses (id, plant_id, code, name, address) VALUES
        ($1,$3,'WH-RAW','Raw Material Store','Plot 14, Industrial Estate, Pune'),
        ($2,$3,'WH-FG','Finished Goods Store','Plot 14, Industrial Estate, Pune')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [WH_RAW, WH_FG, PLANT],
    );
    await client.query(
      `INSERT INTO bins (id, warehouse_id, code, name, capacity) VALUES
        ($1,$5,'A-01','Steel Rack',100000),
        ($2,$5,'A-02','Aluminium Rack',100000),
        ($3,$5,'B-01','Fasteners Bin',500000),
        ($4,$6,'FG-01','Finished Goods Bay',10000)
       ON CONFLICT (id) DO NOTHING`,
      [BIN_STEEL, BIN_ALUM, BIN_BOLT, BIN_FG, WH_RAW, WH_FG],
    );

    await client.query(
      `INSERT INTO suppliers (id, code, name, contact_name, email, phone, address, status, lead_time_days, rating, payment_terms)
       VALUES
        ($1,'SUP-STEEL','Bharat Metals Pvt Ltd','Ravi Sharma','sales@bharatmetals.example','+91-9876543210','Mumbai, India','ACTIVE',7,4.60,'NET30'),
        ($2,'SUP-ALUM','Nova Aluminium Works','Meera Patel','orders@novaaluminium.example','+91-9822001100','Ahmedabad, India','ACTIVE',10,4.20,'NET45'),
        ($3,'SUP-FAST','Precision Fasteners Co','Amit Verma','hello@precisionfast.example','+91-9911002233','Pune, India','ACTIVE',5,3.80,'NET15')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, rating = EXCLUDED.rating`,
      [SUP1, SUP2, SUP3],
    );

    const users: Array<[string, string, string, string, string | null, string | null, string | null, number, string]> = [
      [ADMIN, 'admin@supplysphere.io', 'Asha Kulkarni', 'ADMIN', PLANT, WH_FG, null, 100000000, adminHash],
      [PROCUREMENT, 'procurement@supplysphere.io', 'Rohan Mehta', 'PROCUREMENT_OFFICER', PLANT, null, null, 25000, hash],
      [SUPPLIER_USER, 'supplier@supplysphere.io', 'Neha Rao (Bharat Metals)', 'SUPPLIER', null, null, SUP1, 0, hash],
      [WAREHOUSE, 'warehouse@supplysphere.io', 'Imran Shaikh', 'WAREHOUSE_OPERATOR', PLANT, WH_RAW, null, 0, hash],
      [PLANNER, 'planner@supplysphere.io', 'Priya Nair', 'PRODUCTION_PLANNER', PLANT, WH_FG, null, 0, hash],
      [QUALITY, 'quality@supplysphere.io', 'Vikram Joshi', 'QUALITY_INSPECTOR', PLANT, null, null, 0, hash],
      [FINANCE, 'finance@supplysphere.io', 'Sneha Desai', 'FINANCE_OFFICER', PLANT, null, null, 250000, hash],
    ];
    for (const user of users) {
      await client.query(
        `INSERT INTO users (id, email, full_name, role, plant_id, warehouse_id, supplier_id, approval_limit, password_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (email) DO UPDATE SET
           full_name = EXCLUDED.full_name, role = EXCLUDED.role,
           plant_id = EXCLUDED.plant_id, warehouse_id = EXCLUDED.warehouse_id,
           supplier_id = EXCLUDED.supplier_id, approval_limit = EXCLUDED.approval_limit,
           password_hash = EXCLUDED.password_hash, is_active = true`,
        user,
      );
    }

    const items: Array<[string, string, string, string, string, string, string, number, number, number, number, boolean, boolean, string]> = [
      [ITEM_STEEL, 'RM-STEEL', 'SS-304-STEEL-001', 'Stainless Steel Sheet', 'RAW_MATERIAL', 'KG', 'Metals', 5.5, 500, 200, 7, true, false, 'ACTIVE'],
      [ITEM_ALUM, 'RM-ALUM', 'AL-6061-BAR-001', 'Aluminium Bar 6061', 'RAW_MATERIAL', 'KG', 'Metals', 8.0, 400, 150, 10, true, true, 'ACTIVE'],
      [ITEM_BOLT, 'COMP-BOLT', 'BOLT-M8-001', 'M8 Hex Bolt', 'COMPONENT', 'PCS', 'Fasteners', 0.8, 5000, 2000, 5, true, false, 'ACTIVE'],
      [ITEM_BOX, 'PKG-BOX', 'BOX-PUMP-001', 'Pump Packaging Carton', 'CONSUMABLE', 'PCS', 'Packaging', 1.2, 200, 100, 4, true, false, 'ACTIVE'],
      [ITEM_PUMP, 'FG-PUMP', 'PUMP-CENT-001', 'Centrifugal Pump P-100', 'FINISHED_GOOD', 'PCS', 'Pumps', 450, 20, 10, 14, true, true, 'ACTIVE'],
      [ITEM_VALVE, 'FG-VALVE', 'VALVE-GATE-001', 'Gate Valve G-50', 'FINISHED_GOOD', 'PCS', 'Valves', 320, 15, 8, 12, true, true, 'ACTIVE'],
    ];
    for (const item of items) {
      await client.query(
        `INSERT INTO items
          (id, sku, barcode, name, item_type, uom, category, standard_cost, reorder_point,
           safety_stock, lead_time_days, is_batch_tracked, requires_quality_check, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name, standard_cost = EXCLUDED.standard_cost,
           reorder_point = EXCLUDED.reorder_point, safety_stock = EXCLUDED.safety_stock,
           requires_quality_check = EXCLUDED.requires_quality_check`,
        item,
      );
    }
    await client.query(
      `INSERT INTO item_unit_conversions (id, item_id, from_uom, to_uom, factor)
       VALUES (gen_random_uuid(), $1, 'BOX', 'PCS', 100)
       ON CONFLICT (item_id, from_uom, to_uom) DO UPDATE SET factor = EXCLUDED.factor`,
      [ITEM_BOLT],
    );

    await client.query(
      `INSERT INTO boms (id, item_id, version, status, output_qty, output_uom, effective_from, notes, created_by)
       VALUES
        ($1,$2,1,'ACTIVE',1,'PCS',CURRENT_DATE,'Standard pump bill of materials',$4),
        ($3,$5,1,'ACTIVE',1,'PCS',CURRENT_DATE,'Standard gate valve bill of materials',$4)
       ON CONFLICT (id) DO NOTHING`,
      [BOM_PUMP, ITEM_PUMP, BOM_VALVE, PLANNER, ITEM_VALVE],
    );
    await client.query(
      `INSERT INTO bom_lines (id, bom_id, component_item_id, quantity_per, uom, scrap_percent) VALUES
        (gen_random_uuid(),$1,$3,2.5,'KG',2.0),
        (gen_random_uuid(),$1,$4,0.08,'BOX',1.0),
        (gen_random_uuid(),$1,$5,1,'PCS',0),
        (gen_random_uuid(),$2,$3,1.8,'KG',2.0),
        (gen_random_uuid(),$2,$4,0.04,'BOX',1.0),
        (gen_random_uuid(),$2,$5,1,'PCS',0)
       ON CONFLICT (bom_id, component_item_id) DO NOTHING`,
      [BOM_PUMP, BOM_VALVE, ITEM_STEEL, ITEM_BOLT, ITEM_BOX],
    );

    // Opening stock with traceable batches.
    const opening: Array<[string, string, string, string, number]> = [
      [BATCH_STEEL, 'B-STEEL-001', ITEM_STEEL, BIN_STEEL, 5000],
      [BATCH_ALUM, 'B-ALUM-001', ITEM_ALUM, BIN_ALUM, 3000],
      [BATCH_BOLT, 'B-BOLT-001', ITEM_BOLT, BIN_BOLT, 20000],
      [BATCH_BOX, 'B-BOX-001', ITEM_BOX, BIN_BOLT, 1000],
    ];
    for (const [batchId, batchNumber, itemId, binId, qty] of opening) {
      await client.query(
        `INSERT INTO batches (id, batch_number, item_id, status, source_type, manufacture_date)
         VALUES ($1,$2,$3,'AVAILABLE','ADJUSTMENT',CURRENT_DATE - interval '20 days')
         ON CONFLICT (id) DO NOTHING`,
        [batchId, batchNumber, itemId],
      );
      await client.query(
        `INSERT INTO stock_ledger
          (item_id, warehouse_id, bin_id, batch_id, transaction_type, quantity, unit_cost,
           reference_type, reference_id, reference_number, created_by, notes)
         SELECT $1,$2,$3,$4,'ADJUSTMENT',$5,$6,'SEED_OPENING',NULL,'OPENING',$7,'Seeded opening stock'
         WHERE NOT EXISTS (
           SELECT 1 FROM stock_ledger WHERE item_id = $1 AND reference_type = 'SEED_OPENING'
         )`,
        [itemId, WH_RAW, binId, batchId, qty, itemId === ITEM_STEEL ? 5.5 : 8, WAREHOUSE],
      );
    }

    // A quality-hold aluminium lot from a posted goods receipt.
    await client.query(
      `INSERT INTO purchase_orders
        (id, po_number, supplier_id, plant_id, warehouse_id, created_by, approved_by, status,
         currency, total_amount, expected_date, approved_at, idempotency_key, notes)
       VALUES ($1,'PO-SEED-APPROVED',$2,$3,$4,$5,$6,'PARTIALLY_RECEIVED','USD',8000,
               CURRENT_DATE + 3, now() - interval '9 days','seed-po-approved','Seeded approved order')
       ON CONFLICT (id) DO NOTHING`,
      [PO_APPROVED, SUP2, PLANT, WH_RAW, PROCUREMENT, FINANCE],
    );
    await client.query(
      `INSERT INTO purchase_order_lines (id, po_id, item_id, ordered_qty, received_qty, uom, unit_price, line_total)
       VALUES ($1,$2,$3,1000,300,'KG',8.00,8000)
       ON CONFLICT (po_id, item_id) DO NOTHING`,
      [PO_LINE_APPROVED_ALUM, PO_APPROVED, ITEM_ALUM],
    );
    await client.query(
      `INSERT INTO goods_receipts
        (id, receipt_number, po_id, warehouse_id, received_by, status, received_at, idempotency_key, notes)
       VALUES ($1,'GR-SEED-001',$2,$3,$4,'POSTED',now() - interval '2 days','seed-gr-1','Seeded partial receipt')
       ON CONFLICT (id) DO NOTHING`,
      [RECEIPT, PO_APPROVED, WH_RAW, WAREHOUSE],
    );
    await client.query(
      `INSERT INTO goods_receipt_lines
        (id, receipt_id, po_line_id, item_id, quantity, uom, unit_cost, batch_number, manufacture_date, expiry_date)
       VALUES ($1,$2,$3,$4,300,'KG',8.00,'B-ALUM-QH-001',CURRENT_DATE - interval '10 days',CURRENT_DATE + 355)
       ON CONFLICT (id) DO NOTHING`,
      [RECEIPT_LINE, RECEIPT, PO_LINE_APPROVED_ALUM, ITEM_ALUM],
    );
    await client.query(
      `INSERT INTO batches
        (id, batch_number, item_id, supplier_id, status, source_type, source_id, manufacture_date, expiry_date)
       VALUES ($1,'B-ALUM-QH-001',$2,$3,'QUALITY_HOLD','GOODS_RECEIPT',$4,CURRENT_DATE - interval '10 days',CURRENT_DATE + 355)
       ON CONFLICT (id) DO NOTHING`,
      [BATCH_ALUM_QH, ITEM_ALUM, SUP2, RECEIPT],
    );
    await client.query(
      `INSERT INTO stock_ledger
        (item_id, warehouse_id, bin_id, batch_id, transaction_type, quantity, unit_cost,
         reference_type, reference_id, reference_number, created_by, notes)
       SELECT $1,$2,$3,$4,'PURCHASE_RECEIPT',300,8.00,'GOODS_RECEIPT',$5,'GR-SEED-001',$6,
              'Seeded receipt awaiting quality release'
       WHERE NOT EXISTS (SELECT 1 FROM stock_ledger WHERE reference_type = 'GOODS_RECEIPT' AND reference_id = $5)`,
      [ITEM_ALUM, WH_RAW, BIN_ALUM, BATCH_ALUM_QH, RECEIPT, WAREHOUSE],
    );
    await client.query(
      `INSERT INTO quality_inspections
        (id, inspection_number, reference_type, reference_id, batch_id, status, disposition,
         checklist, notes, created_by, created_at)
       VALUES ($1,'QI-SEED-001','GOODS_RECEIPT',$2,$3,'PENDING','HOLD',
               '{"visual":"pending","dimensions":"pending"}','Incoming aluminium inspection',$4,
               now() - interval '2 days')
       ON CONFLICT (id) DO NOTHING`,
      [QC_PENDING, RECEIPT, BATCH_ALUM_QH, QUALITY],
    );

    // A submitted purchase order for the approval workflow.
    await client.query(
      `INSERT INTO purchase_orders
        (id, po_number, supplier_id, plant_id, warehouse_id, created_by, status, currency,
         total_amount, expected_date, submitted_at, idempotency_key, notes)
       VALUES ($1,'PO-SEED-PENDING',$2,$3,$4,$5,'SUBMITTED','USD',12500,
               CURRENT_DATE + 7, now() - interval '1 day','seed-po-pending','Awaiting finance approval')
       ON CONFLICT (id) DO NOTHING`,
      [PO_PENDING, SUP1, PLANT, WH_RAW, PROCUREMENT],
    );
    await client.query(
      `INSERT INTO purchase_order_lines (id, po_id, item_id, ordered_qty, received_qty, uom, unit_price, line_total) VALUES
        ($1,$3,$4,500,0,'KG',5.00,2500),
        ($2,$3,$5,2000,0,'PCS',5.00,10000)
       ON CONFLICT (po_id, item_id) DO NOTHING`,
      [PO_LINE_PENDING_STEEL, PO_LINE_PENDING_BOLT, PO_PENDING, ITEM_STEEL, ITEM_BOLT],
    );

    // Completed work order with a released finished-goods batch ready for dispatch.
    await client.query(
      `INSERT INTO work_orders
        (id, wo_number, item_id, bom_id, plant_id, warehouse_id, planned_qty, produced_qty,
         status, created_by, released_at, started_at, completed_at, created_at)
       VALUES ($1,'WO-SEED-COMPLETED',$2,$3,$4,$5,5,5,'COMPLETED',$6,
               now() - interval '6 days',now() - interval '6 days',now() - interval '5 days',now() - interval '7 days')
       ON CONFLICT (id) DO NOTHING`,
      [WO_COMPLETED, ITEM_PUMP, BOM_PUMP, PLANT, WH_FG, PLANNER],
    );
    await client.query(
      `INSERT INTO batches
        (id, batch_number, item_id, status, source_type, source_id, manufacture_date)
       VALUES ($1,'FG-SEED-001',$2,'RELEASED','PRODUCTION',$3,CURRENT_DATE - interval '5 days')
       ON CONFLICT (id) DO NOTHING`,
      [BATCH_FG, ITEM_PUMP, WO_COMPLETED],
    );
    await client.query(
      `INSERT INTO stock_ledger
        (item_id, warehouse_id, bin_id, batch_id, transaction_type, quantity, unit_cost,
         reference_type, reference_id, reference_number, created_by, notes)
       SELECT $1,$2,$3,$4,'PRODUCTION_OUTPUT',5,450,'WORK_ORDER',$5,'WO-SEED-COMPLETED',$6,
              'Seeded completed production output'
       WHERE NOT EXISTS (
         SELECT 1 FROM stock_ledger WHERE reference_type = 'WORK_ORDER' AND reference_id = $5
       )`,
      [ITEM_PUMP, WH_FG, BIN_FG, BATCH_FG, WO_COMPLETED, PLANNER],
    );
    const seededIssues: Array<[string, string, number]> = [
      [ITEM_STEEL, BATCH_STEEL, -12.5],
      [ITEM_BOLT, BATCH_BOLT, -40],
      [ITEM_BOX, BATCH_BOX, -5],
    ];
    for (const [itemId, batchId, qty] of seededIssues) {
      await client.query(
        `INSERT INTO stock_ledger
          (item_id, warehouse_id, bin_id, batch_id, transaction_type, quantity, unit_cost,
           reference_type, reference_id, reference_number, created_by, notes)
         SELECT $1,$2,NULL,$3,'PRODUCTION_ISSUE',$4,0,'WORK_ORDER',$5,'WO-SEED-COMPLETED',$6,
                'Seeded material consumption'
         WHERE NOT EXISTS (
           SELECT 1 FROM stock_ledger
           WHERE reference_type = 'WORK_ORDER' AND reference_id = $5
             AND transaction_type = 'PRODUCTION_ISSUE' AND item_id = $1
         )`,
        [itemId, WH_RAW, batchId, qty, WO_COMPLETED, PLANNER],
      );
    }
    await client.query(
      `INSERT INTO production_batches
        (id, batch_id, batch_number, work_order_id, item_id, warehouse_id, qty_produced, status, production_date)
       VALUES ($1,$2,'FG-SEED-001',$3,$4,$5,5,'RELEASED',CURRENT_DATE - interval '5 days')
       ON CONFLICT (id) DO NOTHING`,
      [PB_COMPLETED, BATCH_FG, WO_COMPLETED, ITEM_PUMP, WH_FG],
    );
    await client.query(
      `INSERT INTO production_batch_materials (production_batch_id, item_id, batch_id, quantity)
       SELECT $1, $2, $3, 12.5
       WHERE NOT EXISTS (SELECT 1 FROM production_batch_materials WHERE production_batch_id = $1)`,
      [PB_COMPLETED, ITEM_STEEL, BATCH_STEEL],
    );
    await client.query(
      `INSERT INTO quality_inspections
        (id, inspection_number, reference_type, reference_id, batch_id, status, disposition,
         checklist, notes, inspector_id, inspected_at, created_by, created_at)
       VALUES ($1,'QI-SEED-002','PRODUCTION_BATCH',$2,$3,'PASSED','RELEASE',
               '{"visual":"pass","dimensions":"pass","functional":"pass"}','Seed batch released',
               $4, now() - interval '4 days',$4, now() - interval '5 days')
       ON CONFLICT (id) DO NOTHING`,
      [QC_PASSED, PB_COMPLETED, BATCH_FG, QUALITY],
    );
    await client.query(
      `INSERT INTO dispatches
        (id, dispatch_number, work_order_id, warehouse_id, customer_name, customer_reference,
         status, carrier, notes, created_by, idempotency_key)
       VALUES ($1,'DSP-SEED-001',$2,$3,'Apex Water Systems','CUST-PO-7781','DRAFT',
               'SupplySphere Sandbox Freight','Seeded dispatch awaiting shipment',$4,'seed-dispatch-1')
       ON CONFLICT (id) DO NOTHING`,
      [DISPATCH, WO_COMPLETED, WH_FG, WAREHOUSE],
    );
    await client.query(
      `INSERT INTO dispatch_lines (dispatch_id, item_id, batch_id, quantity)
       SELECT $1, $2, $3, 2
       WHERE NOT EXISTS (SELECT 1 FROM dispatch_lines WHERE dispatch_id = $1)`,
      [DISPATCH, ITEM_PUMP, BATCH_FG],
    );

    // Work order drafts/releases used by the planning demo.
    await client.query(
      `INSERT INTO work_orders
        (id, wo_number, item_id, bom_id, plant_id, warehouse_id, planned_qty, status, created_by,
         scheduled_start, scheduled_end)
       VALUES
        ($1,'WO-SEED-DRAFT',$2,$3,$4,$5,10,'DRAFT',$6,now() + interval '2 days',now() + interval '4 days'),
        ($7,'WO-SEED-RELEASED',$8,$9,$4,$5,8,'DRAFT',$6,now() + interval '1 day',now() + interval '3 days')
       ON CONFLICT (id) DO NOTHING`,
      [WO_DRAFT, ITEM_VALVE, BOM_VALVE, PLANT, WH_RAW, PLANNER, WO_RELEASED, ITEM_PUMP, BOM_PUMP],
    );
    await client.query(
      `INSERT INTO work_order_events (work_order_id, status, note, actor_id)
       SELECT $1, 'DRAFT', 'Seed work order created', $2
       WHERE NOT EXISTS (SELECT 1 FROM work_order_events WHERE work_order_id = $1)`,
      [WO_DRAFT, PLANNER],
    );
    await releaseWorkOrder(client, WO_RELEASED, PLANNER);
  });

  logger.info('Seed data applied');
}

seed()
  .then(async () => {
    await pool.end();
  })
  .catch(async (error) => {
    logger.fatal({ err: error }, 'Seed failed');
    await pool.end();
    process.exit(1);
  });
