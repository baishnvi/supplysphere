export type Role =
  | 'ADMIN'
  | 'PROCUREMENT_OFFICER'
  | 'SUPPLIER'
  | 'WAREHOUSE_OPERATOR'
  | 'PRODUCTION_PLANNER'
  | 'QUALITY_INSPECTOR'
  | 'FINANCE_OFFICER';

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  plantId: string | null;
  warehouseId: string | null;
  supplierId: string | null;
  approvalLimit: number;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasNext?: boolean;
  hasPrevious?: boolean;
}

export interface Plant {
  id: string;
  code: string;
  name: string;
  timezone: string;
}

export interface Warehouse {
  id: string;
  plantId: string;
  code: string;
  name: string;
  address?: string | null;
  plantName?: string;
}

export interface Bin {
  id: string;
  warehouseId: string;
  code: string;
  name: string;
  capacity?: number;
}

export interface Supplier {
  id: string;
  code: string;
  name: string;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'BLOCKED';
  leadTimeDays: number;
  rating: number;
  paymentTerms?: string | null;
  createdAt?: string;
}

export interface Item {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  itemType: 'RAW_MATERIAL' | 'COMPONENT' | 'FINISHED_GOOD' | 'CONSUMABLE';
  uom: string;
  category?: string | null;
  standardCost: number;
  reorderPoint: number;
  safetyStock: number;
  leadTimeDays: number;
  isBatchTracked: boolean;
  requiresQualityCheck: boolean;
  status: 'ACTIVE' | 'INACTIVE';
  conversions?: UnitConversion[];
}

export interface UnitConversion {
  id?: string;
  fromUom: string;
  toUom: string;
  factor: number;
}

export interface PurchaseOrderLine {
  id: string;
  poId?: string;
  itemId: string;
  sku: string;
  itemName: string;
  itemUom?: string;
  orderedQty: number;
  receivedQty: number;
  uom: string;
  unitPrice: number;
  lineTotal: number;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  supplierEmail?: string | null;
  plantId?: string | null;
  warehouseId?: string | null;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CANCELLED';
  currency: string;
  totalAmount: number;
  expectedDate?: string | null;
  supplierReference?: string | null;
  notes?: string | null;
  createdByName: string;
  approvedByName?: string | null;
  submittedAt?: string | null;
  approvedAt?: string | null;
  acknowledgedAt?: string | null;
  lineCount?: number;
  createdAt: string;
  lines?: PurchaseOrderLine[];
}

export interface GoodsReceiptLine {
  id: string;
  poLineId: string;
  itemId: string;
  sku: string;
  itemName: string;
  quantity: number;
  uom: string;
  unitCost: number;
  batchNumber?: string | null;
  batchId?: string | null;
  batchStatus?: string | null;
  manufactureDate?: string | null;
  expiryDate?: string | null;
}

export interface GoodsReceipt {
  id: string;
  receiptNumber: string;
  poId: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  warehouseId: string;
  warehouseName: string;
  status: 'DRAFT' | 'POSTED' | 'CANCELLED';
  receivedByName: string;
  receivedAt: string;
  notes?: string | null;
  lineCount?: number;
  createdAt: string;
  lines?: GoodsReceiptLine[];
}

export interface StockBalance {
  itemId: string;
  sku: string;
  name: string;
  itemType: string;
  uom: string;
  category?: string | null;
  reorderPoint: number;
  safetyStock: number;
  standardCost: number;
  warehouseId: string;
  warehouseName: string;
  warehouseCode: string;
  onHand: number;
  heldQty: number;
  reservedQty: number;
  available: number;
  belowReorder: boolean;
}

export interface LedgerEntry {
  id: string;
  itemId: string;
  sku: string;
  itemName: string;
  uom: string;
  warehouseId: string;
  warehouseName: string;
  batchId?: string | null;
  batchNumber?: string | null;
  transactionType: string;
  quantity: number;
  unitCost: number;
  referenceType: string;
  referenceId?: string | null;
  referenceNumber?: string | null;
  notes?: string | null;
  actorName?: string | null;
  createdAt: string;
}

export interface Batch {
  id: string;
  batchNumber: string;
  itemId: string;
  sku: string;
  itemName: string;
  uom: string;
  supplierId?: string | null;
  supplierName?: string | null;
  manufactureDate?: string | null;
  expiryDate?: string | null;
  status: 'AVAILABLE' | 'QUALITY_HOLD' | 'RELEASED' | 'CONSUMED' | 'REJECTED';
  sourceType: string;
  sourceId?: string | null;
  quantityOnHand: number;
  createdAt: string;
}

export interface Adjustment {
  id: string;
  adjustmentNumber: string;
  itemId: string;
  sku: string;
  itemName: string;
  uom: string;
  warehouseName: string;
  batchNumber?: string | null;
  quantityDelta: number;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requestedByName: string;
  approvedByName?: string | null;
  createdAt: string;
}

export interface Traceability {
  batch: Batch & { item_name?: string; quantity_on_hand?: number };
  ledger: LedgerEntry[];
  receipt?: Record<string, unknown> | null;
  consumedIn: Array<Record<string, unknown>>;
  dispatchedIn: Array<Record<string, unknown>>;
}

export interface BomLine {
  id?: string;
  componentItemId: string;
  sku?: string;
  componentName?: string;
  quantityPer: number;
  uom: string;
  scrapPercent: number;
}

export interface Bom {
  id: string;
  itemId: string;
  sku?: string;
  itemName?: string;
  version: number;
  status: 'DRAFT' | 'ACTIVE' | 'OBSOLETE';
  outputQty: number;
  outputUom: string;
  effectiveFrom?: string | null;
  notes?: string | null;
  createdAt?: string;
  lineCount?: number;
  createdBy?: string | null;
  lines?: BomLine[];
}

export interface WorkOrderSummary {
  id: string;
  woNumber: string;
  itemId: string;
  sku: string;
  itemName: string;
  uom: string;
  plantName: string;
  warehouseName: string;
  plannedQty: number;
  producedQty: number;
  status: WorkOrderStatus;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  createdByName: string;
  createdAt: string;
}

export type WorkOrderStatus =
  | 'DRAFT'
  | 'RELEASED'
  | 'IN_PROGRESS'
  | 'ON_HOLD'
  | 'COMPLETED'
  | 'CANCELLED';

export interface WorkOrderDetail extends WorkOrderSummary {
  bomId?: string | null;
  bomVersion?: number | null;
  holdReason?: string | null;
  releasedAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  reservations: Array<{
    id: string;
    itemId: string;
    sku: string;
    itemName: string;
    uom: string;
    quantity: number;
    status: string;
    onHand: number;
  }>;
  issues: Array<{
    id: string;
    itemId: string;
    sku: string;
    itemName: string;
    uom: string;
    batchId?: string | null;
    batchNumber?: string | null;
    quantity: number;
    createdAt: string;
  }>;
  events: Array<{ id: string; status: string; note?: string | null; actorName?: string | null; createdAt: string }>;
  productionBatches: Array<{
    id: string;
    batchId: string;
    batchNumber: string;
    qtyProduced: number;
    status: string;
    productionDate: string;
  }>;
  inspections: Array<{
    id: string;
    inspectionNumber: string;
    status: string;
    disposition: string;
    notes?: string | null;
    createdAt: string;
  }>;
}

export interface WorkOrderRequirement {
  itemId: string;
  sku: string;
  itemName: string;
  uom: string;
  requiredQty: number;
  available: number;
  shortage: number;
  canFulfil: boolean;
}

export interface QualityInspection {
  id: string;
  inspectionNumber: string;
  referenceType: 'GOODS_RECEIPT' | 'PRODUCTION_BATCH';
  referenceId: string;
  batchId: string;
  batchNumber: string;
  batchStatus: string;
  sku: string;
  itemName: string;
  uom: string;
  status: 'PENDING' | 'PASSED' | 'FAILED' | 'CONDITIONAL';
  disposition: string;
  checklist?: Record<string, string | number | boolean | null>;
  notes?: string | null;
  inspectorName?: string | null;
  createdByName?: string;
  workOrderId?: string | null;
  woNumber?: string | null;
  createdAt: string;
  inspectedAt?: string | null;
}

export interface DispatchLine {
  id?: string;
  itemId: string;
  batchId: string;
  sku?: string;
  itemName?: string;
  batchNumber?: string;
  quantity: number;
  uom?: string;
  batchStatus?: string | null;
}

export interface Dispatch {
  id: string;
  dispatchNumber: string;
  workOrderId?: string | null;
  warehouseId: string;
  warehouseName: string;
  customerName: string;
  customerReference?: string | null;
  status: 'DRAFT' | 'READY' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED';
  carrier?: string | null;
  trackingNumber?: string | null;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  notes?: string | null;
  createdByName: string;
  createdAt: string;
  lineCount?: number;
  lines?: DispatchLine[];
}

export interface DashboardData {
  scope: 'INTERNAL' | 'SUPPLIER';
  counts?: {
    active_suppliers: number;
    open_pos: number;
    open_work_orders: number;
    pending_inspections: number;
    pending_dispatches: number;
    pending_adjustments: number;
  };
  inventoryValue?: number;
  inventoryUnits?: number;
  lowStock?: Array<{
    sku: string;
    name: string;
    uom: string;
    available: number;
    onHand: number;
    reorderPoint: number;
    safetyStock: number;
    warehouseName: string;
  }>;
  pendingApprovals?: Array<{
    id: string;
    poNumber: string;
    totalAmount: number;
    supplierName: string;
    requestedBy: string;
    createdAt: string;
  }>;
  workOrdersByStatus?: Array<{ status: string; count: number }>;
  pendingInspections?: Array<Record<string, unknown>>;
  readyDispatches?: Array<Record<string, unknown>>;
  recentActivity?: Array<Record<string, unknown>>;
  spendByMonth?: Array<{ month: string; orders: number; value: number }>;
  ordersByStatus?: Array<{ status: string; count: number; value: string }>;
  recentOrders?: Array<Record<string, unknown>>;
}

export interface MrpRequirement {
  item_id: string;
  sku: string;
  name: string;
  uom: string;
  item_type: string;
  gross_requirement: number;
  on_hand: number;
  on_order: number;
  safety_target: number;
  reorder_point: number;
  net_requirement: number;
  shortage: number;
  suggested_order_qty: number;
  suggested_order_date: string;
  lead_time_days: number;
  unit_cost: number;
  shortage_value: number;
  sources: string[];
}

export interface MrpResult {
  requirements: MrpRequirement[];
  shortages: MrpRequirement[];
  assumptions: Array<{ code: string; description: string }>;
  errors: string[];
  summary: Record<string, number>;
  generated_at: string;
  horizon_days: number;
  safety_stock_factor: number;
  capacity: CapacityWeek[];
}

export interface CapacityWeek {
  week_start: string;
  planned_units: number;
  capacity_units: number;
  utilization_percent: number;
  overloaded: boolean;
  work_order_count: number;
  available_units: number;
}

export interface ForecastPoint {
  period: string;
  quantity: number;
}

export interface ForecastResult {
  item_id: string | null;
  method: string;
  history: ForecastPoint[];
  forecast: ForecastPoint[];
  baseline_note: string;
  mape_percent: number | null;
}

export interface SupplierPerformance {
  supplier_id: string;
  supplier_name: string;
  purchase_orders: number;
  purchase_value: number;
  on_time_rate: number;
  quality_pass_rate: number;
  fill_rate: number;
  average_lead_time_days: number | null;
  score: number;
  band: 'EXCELLENT' | 'STRONG' | 'WATCH' | 'POOR';
}

export interface InventoryAging {
  buckets: Array<{ bucket: string; batch_count: number; quantity: number; value: number }>;
  oldestLots: Array<{
    batchNumber: string;
    sku: string;
    itemName: string;
    uom: string;
    warehouseName: string;
    quantity: number;
    ageDays: number;
    value: number;
  }>;
  totalValue: number;
}

export interface YieldReport {
  summary: { completedOrders: number; plannedQty: number; producedQty: number; scrapQty: number; yieldPercent: number };
  trend: Array<{ period: string; orders: number; plannedQty: number; producedQty: number; yieldPercent: number }>;
  items: Array<{ sku: string; itemName: string; orders: number; plannedQty: number; producedQty: number; yieldPercent: number }>;
}

export interface FulfillmentReport {
  purchaseSummary: {
    purchaseOrders: number;
    purchaseValue: number;
    orderedQty: number;
    receivedQty: number;
    fillRate: number;
  };
  dispatchSummary: {
    dispatches: number;
    shipped: number;
    delivered: number;
    averageHoursToShip: number;
    averageDaysToDeliver: number;
  };
  purchaseStatusBreakdown: Array<{ status: string; count: number }>;
}

export interface DowntimeReport {
  events: Array<{ workOrderNumber: string; reason: string; startedAt: string; durationMinutes: number }>;
  byReason: Array<{ reason: string; events: number; total_minutes: number }>;
  totalMinutes: number;
}

export interface AuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  actorName?: string | null;
  requestId?: string | null;
  ipAddress?: string | null;
  createdAt: string;
  beforeData?: unknown;
  afterData?: unknown;
}
