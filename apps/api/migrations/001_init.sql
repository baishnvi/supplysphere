-- SupplySphere initial schema
-- PostgreSQL is the single system of record for transactional supply-chain data.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS plants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  timezone text NOT NULL DEFAULT 'UTC',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS warehouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plant_id uuid NOT NULL REFERENCES plants(id),
  code text NOT NULL,
  name text NOT NULL,
  address text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plant_id, code)
);

CREATE TABLE IF NOT EXISTS bins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  capacity numeric(18,4),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (warehouse_id, code)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  contact_name text,
  email text,
  phone text,
  address text,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'BLOCKED')),
  lead_time_days integer NOT NULL DEFAULT 7 CHECK (lead_time_days >= 0),
  rating numeric(3,2) NOT NULL DEFAULT 3.00 CHECK (rating >= 0 AND rating <= 5),
  payment_terms text NOT NULL DEFAULT 'NET30',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  role text NOT NULL CHECK (role IN (
    'ADMIN', 'PROCUREMENT_OFFICER', 'SUPPLIER', 'WAREHOUSE_OPERATOR',
    'PRODUCTION_PLANNER', 'QUALITY_INSPECTOR', 'FINANCE_OFFICER'
  )),
  plant_id uuid REFERENCES plants(id),
  warehouse_id uuid REFERENCES warehouses(id),
  supplier_id uuid REFERENCES suppliers(id),
  approval_limit numeric(14,2) NOT NULL DEFAULT 0 CHECK (approval_limit >= 0),
  is_active boolean NOT NULL DEFAULT true,
  token_version integer NOT NULL DEFAULT 0,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  replaced_by_hash text,
  user_agent text,
  ip_address text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE,
  barcode text UNIQUE,
  name text NOT NULL,
  description text,
  item_type text NOT NULL CHECK (item_type IN ('RAW_MATERIAL', 'COMPONENT', 'FINISHED_GOOD', 'CONSUMABLE')),
  uom text NOT NULL,
  category text NOT NULL DEFAULT 'General',
  standard_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (standard_cost >= 0),
  reorder_point numeric(18,4) NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
  safety_stock numeric(18,4) NOT NULL DEFAULT 0 CHECK (safety_stock >= 0),
  lead_time_days integer NOT NULL DEFAULT 7 CHECK (lead_time_days >= 0),
  is_batch_tracked boolean NOT NULL DEFAULT true,
  requires_quality_check boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS item_unit_conversions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  from_uom text NOT NULL,
  to_uom text NOT NULL,
  factor numeric(18,6) NOT NULL CHECK (factor > 0),
  UNIQUE (item_id, from_uom, to_uom)
);

CREATE TABLE IF NOT EXISTS boms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES items(id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'OBSOLETE')),
  output_qty numeric(18,4) NOT NULL DEFAULT 1 CHECK (output_qty > 0),
  output_uom text NOT NULL,
  effective_from date NOT NULL DEFAULT CURRENT_DATE,
  notes text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_bom_one_active
  ON boms(item_id) WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS bom_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bom_id uuid NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
  component_item_id uuid NOT NULL REFERENCES items(id),
  quantity_per numeric(18,6) NOT NULL CHECK (quantity_per > 0),
  uom text NOT NULL,
  scrap_percent numeric(6,3) NOT NULL DEFAULT 0 CHECK (scrap_percent >= 0 AND scrap_percent < 100),
  UNIQUE (bom_id, component_item_id)
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number text NOT NULL UNIQUE,
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  plant_id uuid REFERENCES plants(id),
  warehouse_id uuid REFERENCES warehouses(id),
  created_by uuid NOT NULL REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED')
  ),
  currency text NOT NULL DEFAULT 'USD',
  total_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  expected_date date,
  supplier_reference text,
  notes text,
  submitted_at timestamptz,
  approved_at timestamptz,
  acknowledged_at timestamptz,
  cancelled_at timestamptz,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_po_supplier ON purchase_orders(supplier_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(status, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES items(id),
  ordered_qty numeric(18,4) NOT NULL CHECK (ordered_qty > 0),
  received_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  uom text NOT NULL,
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  line_total numeric(14,2) NOT NULL CHECK (line_total >= 0),
  UNIQUE (po_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_po_lines_po ON purchase_order_lines(po_id);

CREATE TABLE IF NOT EXISTS goods_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number text NOT NULL UNIQUE,
  po_id uuid NOT NULL REFERENCES purchase_orders(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  received_by uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'POSTED', 'CANCELLED')),
  received_at timestamptz NOT NULL DEFAULT now(),
  notes text,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_receipts_po ON goods_receipts(po_id);

CREATE TABLE IF NOT EXISTS goods_receipt_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
  po_line_id uuid NOT NULL REFERENCES purchase_order_lines(id),
  item_id uuid NOT NULL REFERENCES items(id),
  quantity numeric(18,4) NOT NULL CHECK (quantity > 0),
  uom text NOT NULL,
  unit_cost numeric(14,2) NOT NULL CHECK (unit_cost >= 0),
  batch_number text,
  manufacture_date date,
  expiry_date date,
  UNIQUE (receipt_id, po_line_id, batch_number)
);
CREATE INDEX IF NOT EXISTS idx_receipt_lines_receipt ON goods_receipt_lines(receipt_id);

CREATE TABLE IF NOT EXISTS batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_number text NOT NULL UNIQUE,
  item_id uuid NOT NULL REFERENCES items(id),
  supplier_id uuid REFERENCES suppliers(id),
  manufacture_date date,
  expiry_date date,
  status text NOT NULL DEFAULT 'AVAILABLE' CHECK (
    status IN ('AVAILABLE', 'QUALITY_HOLD', 'RELEASED', 'CONSUMED', 'REJECTED')
  ),
  source_type text CHECK (source_type IN ('GOODS_RECEIPT', 'PRODUCTION', 'ADJUSTMENT')),
  source_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_batches_item_status ON batches(item_id, status);

CREATE TABLE IF NOT EXISTS stock_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES items(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  bin_id uuid REFERENCES bins(id),
  batch_id uuid REFERENCES batches(id),
  transaction_type text NOT NULL CHECK (transaction_type IN (
    'PURCHASE_RECEIPT', 'PRODUCTION_ISSUE', 'PRODUCTION_OUTPUT',
    'ADJUSTMENT', 'DISPATCH', 'RETURN'
  )),
  quantity numeric(18,4) NOT NULL CHECK (quantity <> 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  reference_type text NOT NULL,
  reference_id uuid,
  reference_number text,
  created_by uuid REFERENCES users(id),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ledger_item_wh ON stock_ledger(item_id, warehouse_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_batch ON stock_ledger(batch_id);
CREATE INDEX IF NOT EXISTS idx_ledger_reference ON stock_ledger(reference_type, reference_id);

CREATE OR REPLACE FUNCTION enforce_non_negative_stock() RETURNS trigger AS $$
DECLARE
  current_balance numeric;
BEGIN
  IF NEW.quantity < 0 THEN
    PERFORM pg_advisory_xact_lock(hashtext(NEW.item_id::text || ':' || NEW.warehouse_id::text));
    SELECT COALESCE(SUM(quantity), 0) INTO current_balance
      FROM stock_ledger
      WHERE item_id = NEW.item_id AND warehouse_id = NEW.warehouse_id;
    IF current_balance + NEW.quantity < 0 THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK: item % in warehouse % has %, attempted %',
        NEW.item_id, NEW.warehouse_id, current_balance, NEW.quantity
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_stock_non_negative ON stock_ledger;
CREATE TRIGGER trg_stock_non_negative
  BEFORE INSERT ON stock_ledger
  FOR EACH ROW EXECUTE FUNCTION enforce_non_negative_stock();

CREATE TABLE IF NOT EXISTS work_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wo_number text NOT NULL UNIQUE,
  item_id uuid NOT NULL REFERENCES items(id),
  bom_id uuid REFERENCES boms(id),
  plant_id uuid NOT NULL REFERENCES plants(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  planned_qty numeric(18,4) NOT NULL CHECK (planned_qty > 0),
  produced_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (produced_qty >= 0),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED')
  ),
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  hold_reason text,
  created_by uuid NOT NULL REFERENCES users(id),
  released_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (scheduled_end IS NULL OR scheduled_start IS NULL OR scheduled_end >= scheduled_start)
);
CREATE INDEX IF NOT EXISTS idx_wo_status ON work_orders(status, scheduled_start);
CREATE INDEX IF NOT EXISTS idx_wo_item ON work_orders(item_id);

CREATE TABLE IF NOT EXISTS work_order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  status text NOT NULL,
  note text,
  actor_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wo_events ON work_order_events(work_order_id, created_at);

CREATE TABLE IF NOT EXISTS stock_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES items(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  quantity numeric(18,4) NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CONSUMED', 'RELEASED')),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_reservations_item_wh ON stock_reservations(item_id, warehouse_id, status);
CREATE INDEX IF NOT EXISTS idx_reservations_wo ON stock_reservations(work_order_id, status);

CREATE TABLE IF NOT EXISTS work_order_material_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  reservation_id uuid REFERENCES stock_reservations(id),
  item_id uuid NOT NULL REFERENCES items(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  batch_id uuid REFERENCES batches(id),
  quantity numeric(18,4) NOT NULL CHECK (quantity > 0),
  issued_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wo_issues_wo ON work_order_material_issues(work_order_id);

CREATE TABLE IF NOT EXISTS production_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL UNIQUE REFERENCES batches(id),
  batch_number text NOT NULL UNIQUE,
  work_order_id uuid NOT NULL REFERENCES work_orders(id),
  item_id uuid NOT NULL REFERENCES items(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  qty_produced numeric(18,4) NOT NULL CHECK (qty_produced > 0),
  status text NOT NULL DEFAULT 'QUALITY_HOLD' CHECK (
    status IN ('QUALITY_HOLD', 'RELEASED', 'REJECTED')
  ),
  production_date date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production_batch_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_batch_id uuid NOT NULL REFERENCES production_batches(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES items(id),
  batch_id uuid NOT NULL REFERENCES batches(id),
  quantity numeric(18,4) NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pbm_batch ON production_batch_materials(batch_id);

CREATE TABLE IF NOT EXISTS quality_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inspection_number text NOT NULL UNIQUE,
  reference_type text NOT NULL CHECK (reference_type IN ('GOODS_RECEIPT', 'PRODUCTION_BATCH')),
  reference_id uuid NOT NULL,
  batch_id uuid NOT NULL REFERENCES batches(id),
  status text NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'PASSED', 'FAILED', 'CONDITIONAL')
  ),
  disposition text CHECK (disposition IN ('HOLD', 'RELEASE', 'REJECT')),
  checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  inspector_id uuid REFERENCES users(id),
  inspected_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_quality_status ON quality_inspections(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quality_batch ON quality_inspections(batch_id);

CREATE TABLE IF NOT EXISTS dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_number text NOT NULL UNIQUE,
  work_order_id uuid REFERENCES work_orders(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  customer_name text NOT NULL,
  customer_reference text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'READY', 'SHIPPED', 'DELIVERED', 'CANCELLED')
  ),
  carrier text,
  tracking_number text,
  shipped_at timestamptz,
  delivered_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  idempotency_key text UNIQUE,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dispatch_status ON dispatches(status, created_at DESC);

CREATE TABLE IF NOT EXISTS dispatch_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_id uuid NOT NULL REFERENCES dispatches(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES items(id),
  batch_id uuid NOT NULL REFERENCES batches(id),
  quantity numeric(18,4) NOT NULL CHECK (quantity > 0),
  UNIQUE (dispatch_id, batch_id)
);

CREATE TABLE IF NOT EXISTS stock_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  adjustment_number text NOT NULL UNIQUE,
  item_id uuid NOT NULL REFERENCES items(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  bin_id uuid REFERENCES bins(id),
  batch_id uuid REFERENCES batches(id),
  quantity_delta numeric(18,4) NOT NULL CHECK (quantity_delta <> 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  requested_by uuid NOT NULL REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_adjustments_status ON stock_adjustments(status, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  request_id text,
  ip_address text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS job_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_name text NOT NULL,
  job_name text NOT NULL,
  job_id text,
  status text NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'RETRYING')),
  attempts integer NOT NULL DEFAULT 0,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  error text,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON job_executions(status, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  event_id text NOT NULL,
  payload jsonb NOT NULL,
  signature_valid boolean NOT NULL DEFAULT false,
  processed_at timestamptz,
  processing_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, event_id)
);

CREATE TABLE IF NOT EXISTS planning_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid REFERENCES users(id),
  horizon_days integer NOT NULL,
  status text NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
  assumptions jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  error text,
  duration_ms integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Authoritative on-hand view (physical stock, including quarantine).
CREATE OR REPLACE VIEW v_stock_on_hand AS
SELECT item_id, warehouse_id, COALESCE(SUM(quantity), 0)::numeric(18,4) AS on_hand
FROM stock_ledger
GROUP BY item_id, warehouse_id;

-- Available-to-promise: physical stock minus quarantined/rejected lots minus active reservations.
CREATE OR REPLACE VIEW v_stock_available AS
WITH ledger AS (
  SELECT item_id, warehouse_id, SUM(quantity) AS on_hand
  FROM stock_ledger
  GROUP BY item_id, warehouse_id
), held AS (
  SELECT sl.item_id, sl.warehouse_id, SUM(sl.quantity) AS held_qty
  FROM stock_ledger sl
  JOIN batches b ON b.id = sl.batch_id
  WHERE b.status IN ('QUALITY_HOLD', 'REJECTED')
  GROUP BY sl.item_id, sl.warehouse_id
), reserved AS (
  SELECT item_id, warehouse_id, SUM(quantity) AS reserved_qty
  FROM stock_reservations
  WHERE status = 'ACTIVE'
  GROUP BY item_id, warehouse_id
)
SELECT l.item_id,
       l.warehouse_id,
       l.on_hand::numeric(18,4) AS on_hand,
       COALESCE(h.held_qty, 0)::numeric(18,4) AS held_qty,
       COALESCE(r.reserved_qty, 0)::numeric(18,4) AS reserved_qty,
       (l.on_hand - COALESCE(h.held_qty, 0) - COALESCE(r.reserved_qty, 0))::numeric(18,4) AS available
FROM ledger l
LEFT JOIN held h ON h.item_id = l.item_id AND h.warehouse_id = l.warehouse_id
LEFT JOIN reserved r ON r.item_id = l.item_id AND r.warehouse_id = l.warehouse_id;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers','users','items','boms','purchase_orders','goods_receipts','work_orders','dispatches']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated ON %I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%I_updated BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
END;
$$;
