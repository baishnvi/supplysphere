import { Router } from 'express';
import { query } from '../../db';
import { asyncHandler, sendData } from '../../lib/http';

const router = Router();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = req.authUser!;

    if (user.role === 'SUPPLIER') {
      const [orders, quality, recentOrders] = await Promise.all([
        query(
          `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(total_amount),0) AS value
           FROM purchase_orders WHERE supplier_id = $1 GROUP BY status`,
          [user.supplierId],
        ),
        query(
          `SELECT COUNT(*)::int AS pending
           FROM quality_inspections qi
           JOIN goods_receipts gr ON gr.id = qi.reference_id AND qi.reference_type = 'GOODS_RECEIPT'
           JOIN purchase_orders po ON po.id = gr.po_id
           WHERE po.supplier_id = $1 AND qi.status = 'PENDING'`,
          [user.supplierId],
        ),
        query(
          `SELECT po_number, status, total_amount, expected_date, created_at
           FROM purchase_orders WHERE supplier_id = $1 ORDER BY created_at DESC LIMIT 6`,
          [user.supplierId],
        ),
      ]);
      sendData(res, {
        scope: 'SUPPLIER',
        ordersByStatus: orders.rows,
        pendingInspections: Number(quality.rows[0]?.pending ?? 0),
        recentOrders: recentOrders.rows,
      });
      return;
    }

    const [counts, inventory, lowStock, pendingApprovals, woStatus, pendingInspections, readyDispatches, recentActivity, spendByMonth] =
      await Promise.all([
        query(
          `SELECT
             (SELECT COUNT(*)::int FROM suppliers WHERE status = 'ACTIVE') AS active_suppliers,
             (SELECT COUNT(*)::int FROM purchase_orders WHERE status IN ('DRAFT','SUBMITTED','APPROVED','PARTIALLY_RECEIVED')) AS open_pos,
             (SELECT COUNT(*)::int FROM work_orders WHERE status IN ('DRAFT','RELEASED','IN_PROGRESS','ON_HOLD')) AS open_work_orders,
             (SELECT COUNT(*)::int FROM quality_inspections WHERE status = 'PENDING') AS pending_inspections,
             (SELECT COUNT(*)::int FROM dispatches WHERE status IN ('DRAFT','READY')) AS pending_dispatches,
             (SELECT COUNT(*)::int FROM stock_adjustments WHERE status = 'PENDING') AS pending_adjustments`,
        ),
        query(
          `SELECT COALESCE(SUM(v.on_hand * i.standard_cost), 0) AS total_value,
                  COALESCE(SUM(v.on_hand), 0) AS total_units
           FROM v_stock_available v JOIN items i ON i.id = v.item_id`,
        ),
        query(
          `SELECT i.sku, i.name, i.uom, i.reorder_point, i.safety_stock,
                  SUM(v.available) AS available, SUM(v.on_hand) AS on_hand,
                  w.name AS warehouse_name
           FROM v_stock_available v
           JOIN items i ON i.id = v.item_id
           JOIN warehouses w ON w.id = v.warehouse_id
           WHERE v.available < i.reorder_point
           GROUP BY i.id, i.sku, i.name, i.uom, i.reorder_point, i.safety_stock, w.name
           ORDER BY (i.reorder_point - SUM(v.available)) DESC LIMIT 8`,
        ),
        query(
          `SELECT po.id, po.po_number, po.total_amount, po.status, po.created_at,
                  s.name AS supplier_name, u.full_name AS requested_by
           FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
           JOIN users u ON u.id = po.created_by
           WHERE po.status = 'SUBMITTED' ORDER BY po.created_at ASC LIMIT 6`,
        ),
        query(
          `SELECT status, COUNT(*)::int AS count FROM work_orders GROUP BY status`,
        ),
        query(
          `SELECT qi.id, qi.inspection_number, qi.status, qi.created_at, b.batch_number,
                  i.name AS item_name
           FROM quality_inspections qi JOIN batches b ON b.id = qi.batch_id
           JOIN items i ON i.id = b.item_id
           WHERE qi.status = 'PENDING' ORDER BY qi.created_at ASC LIMIT 6`,
        ),
        query(
          `SELECT d.id, d.dispatch_number, d.customer_name, d.status, d.created_at
           FROM dispatches d WHERE d.status IN ('DRAFT','READY') ORDER BY d.created_at ASC LIMIT 6`,
        ),
        query(
          `SELECT al.action, al.entity_type, al.entity_id, al.created_at, u.full_name AS actor_name
           FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_id
           ORDER BY al.created_at DESC LIMIT 8`,
        ),
        query(
          `SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
                  COUNT(*)::int AS orders, COALESCE(SUM(total_amount),0) AS value
           FROM purchase_orders
           WHERE created_at > now() - interval '6 months'
           GROUP BY 1 ORDER BY 1`,
        ),
      ]);

    sendData(res, {
      scope: 'INTERNAL',
      counts: counts.rows[0],
      inventoryValue: Number(inventory.rows[0]?.total_value ?? 0),
      inventoryUnits: Number(inventory.rows[0]?.total_units ?? 0),
      lowStock: lowStock.rows.map((row) => ({
        sku: row.sku,
        name: row.name,
        uom: row.uom,
        available: Number(row.available),
        onHand: Number(row.on_hand),
        reorderPoint: Number(row.reorder_point),
        safetyStock: Number(row.safety_stock),
        warehouseName: row.warehouse_name,
      })),
      pendingApprovals: pendingApprovals.rows.map((row) => ({
        id: row.id,
        poNumber: row.po_number,
        totalAmount: Number(row.total_amount),
        supplierName: row.supplier_name,
        requestedBy: row.requested_by,
        createdAt: row.created_at,
      })),
      workOrdersByStatus: woStatus.rows,
      pendingInspections: pendingInspections.rows,
      readyDispatches: readyDispatches.rows,
      recentActivity: recentActivity.rows,
      spendByMonth: spendByMonth.rows.map((row) => ({
        month: row.month,
        orders: row.orders,
        value: Number(row.value),
      })),
    });
  }),
);

router.get(
  '/audit',
  asyncHandler(async (req, res) => {
    if (!['ADMIN', 'FINANCE_OFFICER'].includes(req.authUser!.role)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Audit history is restricted to administrators and finance officers',
          requestId: req.requestId,
        },
      });
      return;
    }
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 25)));
    const [rows, count] = await Promise.all([
      query(
        `SELECT al.*, u.full_name AS actor_name FROM audit_logs al
         LEFT JOIN users u ON u.id = al.actor_id
         ORDER BY al.created_at DESC LIMIT $1 OFFSET $2`,
        [pageSize, (page - 1) * pageSize],
      ),
      query<{ count: string }>('SELECT COUNT(*)::text AS count FROM audit_logs'),
    ]);
    sendData(res, rows.rows, {
      page,
      pageSize,
      total: Number(count.rows[0]?.count ?? 0),
      totalPages: Math.max(1, Math.ceil(Number(count.rows[0]?.count ?? 0) / pageSize)),
    });
  }),
);

export default router;
