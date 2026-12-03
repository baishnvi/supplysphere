from datetime import date
from typing import Any
from uuid import UUID

from .db import fetch_all, fetch_one


def load_items(warehouse_id: UUID | None = None) -> list[dict[str, Any]]:
    if warehouse_id:
        return fetch_all(
            """
            SELECT i.id, i.sku, i.name, i.uom, i.item_type, i.standard_cost,
                   i.reorder_point, i.safety_stock, i.lead_time_days,
                   COALESCE(SUM(v.available), 0) AS on_hand
            FROM items i
            LEFT JOIN v_stock_available v
              ON v.item_id = i.id AND v.warehouse_id = %s
            WHERE i.status = 'ACTIVE'
            GROUP BY i.id
            ORDER BY i.sku
            """,
            (str(warehouse_id),),
        )
    return fetch_all(
        """
        SELECT i.id, i.sku, i.name, i.uom, i.item_type, i.standard_cost,
               i.reorder_point, i.safety_stock, i.lead_time_days,
               COALESCE(SUM(v.available), 0) AS on_hand
        FROM items i
        LEFT JOIN v_stock_available v ON v.item_id = i.id
        WHERE i.status = 'ACTIVE'
        GROUP BY i.id
        ORDER BY i.sku
        """
    )


def load_on_order() -> list[dict[str, Any]]:
    return fetch_all(
        """
        SELECT pol.item_id, SUM(GREATEST(pol.ordered_qty - pol.received_qty, 0)) AS on_order
        FROM purchase_order_lines pol
        JOIN purchase_orders po ON po.id = pol.po_id
        WHERE po.status IN ('APPROVED', 'PARTIALLY_RECEIVED')
        GROUP BY pol.item_id
        """
    )


def load_active_boms() -> list[dict[str, Any]]:
    return fetch_all(
        """
        SELECT b.id, b.item_id, b.output_qty, b.output_uom, i.uom AS item_uom,
               i.sku AS item_sku,
               COALESCE(
                 json_agg(
                   json_build_object(
                     'component_item_id', bl.component_item_id,
                     'quantity_per', bl.quantity_per,
                     'uom', bl.uom,
                     'scrap_percent', bl.scrap_percent,
                     'component_uom', ci.uom,
                     'component_sku', ci.sku,
                     'component_name', ci.name
                   ) ORDER BY ci.sku
                 ) FILTER (WHERE bl.id IS NOT NULL),
                 '[]'::json
               ) AS lines
        FROM boms b
        JOIN items i ON i.id = b.item_id
        LEFT JOIN bom_lines bl ON bl.bom_id = b.id
        LEFT JOIN items ci ON ci.id = bl.component_item_id
        WHERE b.status = 'ACTIVE'
        GROUP BY b.id, i.uom, i.sku
        """
    )


def load_unit_conversions() -> list[dict[str, Any]]:
    return fetch_all("SELECT item_id, from_uom, to_uom, factor FROM item_unit_conversions")


def load_draft_work_orders(warehouse_id: UUID | None = None) -> list[dict[str, Any]]:
    if warehouse_id:
        return fetch_all(
            """
            SELECT id, wo_number, item_id, planned_qty - produced_qty AS remaining_qty,
                   COALESCE(scheduled_start::date, CURRENT_DATE) AS due_date
            FROM work_orders
            WHERE status = 'DRAFT' AND warehouse_id = %s
            """,
            (str(warehouse_id),),
        )
    return fetch_all(
        """
        SELECT id, wo_number, item_id, planned_qty - produced_qty AS remaining_qty,
               COALESCE(scheduled_start::date, CURRENT_DATE) AS due_date
        FROM work_orders
        WHERE status = 'DRAFT'
        """
    )


def load_capacity_work_orders(horizon_days: int) -> list[dict[str, Any]]:
    return fetch_all(
        """
        SELECT date_trunc('week', COALESCE(scheduled_start, now()))::date AS week_start,
               COUNT(*)::int AS work_order_count,
               COALESCE(SUM(planned_qty - produced_qty), 0) AS planned_units
        FROM work_orders
        WHERE status IN ('DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD')
          AND COALESCE(scheduled_start, now()) <= now() + make_interval(days => %s)
        GROUP BY 1
        ORDER BY 1
        """,
        (horizon_days,),
    )


def load_production_history(item_id: UUID | None = None, months: int = 12) -> list[dict[str, Any]]:
    if item_id:
        return fetch_all(
            """
            SELECT to_char(date_trunc('month', completed_at), 'YYYY-MM') AS period,
                   COALESCE(SUM(produced_qty), 0) AS quantity
            FROM work_orders
            WHERE status = 'COMPLETED'
              AND completed_at >= date_trunc('month', CURRENT_DATE) - make_interval(months => %s)
              AND item_id = %s
            GROUP BY 1 ORDER BY 1
            """,
            (months, str(item_id)),
        )
    return fetch_all(
        """
        SELECT to_char(date_trunc('month', completed_at), 'YYYY-MM') AS period,
               COALESCE(SUM(produced_qty), 0) AS quantity
        FROM work_orders
        WHERE status = 'COMPLETED'
          AND completed_at >= date_trunc('month', CURRENT_DATE) - make_interval(months => %s)
        GROUP BY 1 ORDER BY 1
        """,
        (months,),
    )


def load_supplier_performance(
    supplier_id: UUID | None = None, date_from: date | None = None, date_to: date | None = None
) -> list[dict[str, Any]]:
    conditions = ["po.status <> 'CANCELLED'"]
    params: list[Any] = []
    if supplier_id:
        params.append(str(supplier_id))
        conditions.append(f"po.supplier_id = %s")
    if date_from:
        params.append(date_from)
        conditions.append("po.created_at::date >= %s")
    if date_to:
        params.append(date_to)
        conditions.append("po.created_at::date <= %s")
    where = " AND ".join(conditions)
    return fetch_all(
        f"""
        WITH po_stats AS (
          SELECT po.supplier_id,
                 COUNT(DISTINCT po.id)::int AS purchase_orders,
                 COALESCE(SUM(DISTINCT po.total_amount), 0) AS purchase_value,
                 COALESCE(SUM(pol.ordered_qty), 0) AS ordered_qty,
                 COALESCE(SUM(pol.received_qty), 0) AS received_qty,
                 COALESCE(AVG(s.rating), 0) AS supplier_rating
          FROM purchase_orders po
          JOIN suppliers s ON s.id = po.supplier_id
          LEFT JOIN purchase_order_lines pol ON pol.po_id = po.id
          WHERE {where}
          GROUP BY po.supplier_id
        ), receipt_stats AS (
          SELECT po.supplier_id,
                 AVG(EXTRACT(EPOCH FROM (gr.received_at - po.created_at)) / 86400) AS lead_time_days,
                 AVG(CASE WHEN po.expected_date IS NULL OR gr.received_at::date <= po.expected_date + 1
                          THEN 1.0 ELSE 0.0 END) AS on_time_rate
          FROM goods_receipts gr
          JOIN purchase_orders po ON po.id = gr.po_id
          WHERE gr.status = 'POSTED'
          GROUP BY po.supplier_id
        ), quality_stats AS (
          SELECT po.supplier_id,
                 AVG(CASE WHEN qi.status = 'PASSED' THEN 1.0 ELSE 0.0 END) AS quality_pass_rate
          FROM quality_inspections qi
          JOIN batches b ON b.id = qi.batch_id
          LEFT JOIN goods_receipt_lines grl
            ON grl.batch_number = b.batch_number AND grl.item_id = b.item_id
          LEFT JOIN goods_receipts gr ON gr.id = grl.receipt_id
          LEFT JOIN purchase_orders po ON po.id = gr.po_id
          WHERE qi.status IN ('PASSED', 'FAILED', 'CONDITIONAL')
            AND po.supplier_id IS NOT NULL
          GROUP BY po.supplier_id
        )
        SELECT s.id AS supplier_id, s.name AS supplier_name,
               ps.purchase_orders, ps.purchase_value,
               COALESCE(rs.on_time_rate, 0) AS on_time_rate,
               COALESCE(qs.quality_pass_rate, 0) AS quality_pass_rate,
               CASE WHEN ps.ordered_qty > 0 THEN ps.received_qty / ps.ordered_qty ELSE 0 END AS fill_rate,
               rs.lead_time_days,
               ps.supplier_rating,
               (0.35 * COALESCE(rs.on_time_rate, 0) * 100
                + 0.25 * COALESCE(qs.quality_pass_rate, 0) * 100
                + 0.25 * CASE WHEN ps.ordered_qty > 0 THEN ps.received_qty / ps.ordered_qty ELSE 0 END * 100
                + 0.15 * (ps.supplier_rating / 5.0) * 100) AS score
        FROM suppliers s
        JOIN po_stats ps ON ps.supplier_id = s.id
        LEFT JOIN receipt_stats rs ON rs.supplier_id = s.id
        LEFT JOIN quality_stats qs ON qs.supplier_id = s.id
        ORDER BY score DESC, s.name
        LIMIT 100
        """,
        tuple(params),
    )


def load_inventory_aging(warehouse_id: UUID | None = None) -> list[dict[str, Any]]:
    warehouse_condition = ""
    params: tuple = ()
    if warehouse_id:
        warehouse_condition = "AND sl.warehouse_id = %s"
        params = (str(warehouse_id),)
    return fetch_all(
        f"""
        WITH batch_stock AS (
          SELECT b.id AS batch_id, b.batch_number, b.item_id, sl.warehouse_id,
                 SUM(sl.quantity) AS quantity,
                 COALESCE(b.manufacture_date, b.created_at::date) AS born_on,
                 i.standard_cost, i.sku, i.name AS item_name, i.uom,
                 w.name AS warehouse_name
          FROM batches b
          JOIN stock_ledger sl ON sl.batch_id = b.id
          JOIN items i ON i.id = b.item_id
          JOIN warehouses w ON w.id = sl.warehouse_id
          WHERE b.status IN ('AVAILABLE', 'RELEASED')
            {warehouse_condition}
          GROUP BY b.id, b.batch_number, b.item_id, sl.warehouse_id, b.manufacture_date,
                   b.created_at, i.standard_cost, i.sku, i.name, i.uom, w.name
          HAVING SUM(sl.quantity) > 0
        ), aged AS (
          SELECT *, (CURRENT_DATE - born_on) AS age_days,
                 quantity * standard_cost AS value
          FROM batch_stock
        )
        SELECT CASE
                 WHEN age_days <= 30 THEN '0-30'
                 WHEN age_days <= 60 THEN '31-60'
                 WHEN age_days <= 90 THEN '61-90'
                 ELSE '90+'
               END AS bucket,
               COUNT(*)::int AS batch_count,
               COALESCE(SUM(quantity), 0) AS quantity,
               COALESCE(SUM(value), 0) AS value
        FROM aged
        GROUP BY 1
        ORDER BY MIN(age_days)
        """,
        params,
    )


def load_aging_lots(warehouse_id: UUID | None = None, limit: int = 20) -> list[dict[str, Any]]:
    warehouse_condition = ""
    params: list[Any] = []
    if warehouse_id:
        warehouse_condition = "AND sl.warehouse_id = %s"
        params.append(str(warehouse_id))
    params.append(limit)
    return fetch_all(
        f"""
        SELECT b.batch_number, i.sku, i.name AS item_name, i.uom, w.name AS warehouse_name,
               SUM(sl.quantity) AS quantity,
               (CURRENT_DATE - COALESCE(b.manufacture_date, b.created_at::date)) AS age_days,
               SUM(sl.quantity) * i.standard_cost AS value
        FROM batches b
        JOIN stock_ledger sl ON sl.batch_id = b.id
        JOIN items i ON i.id = b.item_id
        JOIN warehouses w ON w.id = sl.warehouse_id
        WHERE b.status IN ('AVAILABLE', 'RELEASED')
          {warehouse_condition}
        GROUP BY b.id, i.sku, i.name, i.uom, i.standard_cost, w.name
        HAVING SUM(sl.quantity) > 0
        ORDER BY age_days DESC
        LIMIT %s
        """,
        tuple(params),
    )


def load_production_yield(
    item_id: UUID | None = None, date_from: date | None = None, date_to: date | None = None
) -> dict[str, Any]:
    conditions = ["status = 'COMPLETED'"]
    params: list[Any] = []
    if item_id:
        params.append(str(item_id))
        conditions.append("item_id = %s")
    if date_from:
        params.append(date_from)
        conditions.append("completed_at::date >= %s")
    if date_to:
        params.append(date_to)
        conditions.append("completed_at::date <= %s")
    where = " AND ".join(conditions)
    summary = fetch_one(
        f"""
        SELECT COUNT(*)::int AS completed_orders,
               COALESCE(SUM(planned_qty), 0) AS planned_qty,
               COALESCE(SUM(produced_qty), 0) AS produced_qty,
               COALESCE(SUM(planned_qty - produced_qty), 0) AS scrap_qty,
               CASE WHEN SUM(planned_qty) > 0 THEN SUM(produced_qty) / SUM(planned_qty) * 100 ELSE 0 END AS yield_percent
        FROM work_orders WHERE {where}
        """,
        tuple(params),
    )
    trend = fetch_all(
        f"""
        SELECT to_char(date_trunc('month', completed_at), 'YYYY-MM') AS period,
               COUNT(*)::int AS orders,
               SUM(planned_qty) AS planned_qty,
               SUM(produced_qty) AS produced_qty,
               CASE WHEN SUM(planned_qty) > 0 THEN SUM(produced_qty) / SUM(planned_qty) * 100 ELSE 0 END AS yield_percent
        FROM work_orders WHERE {where}
        GROUP BY 1 ORDER BY 1
        """,
        tuple(params),
    )
    items = fetch_all(
        f"""
        SELECT i.sku, i.name AS item_name, COUNT(*)::int AS orders,
               SUM(wo.planned_qty) AS planned_qty, SUM(wo.produced_qty) AS produced_qty,
               CASE WHEN SUM(wo.planned_qty) > 0 THEN SUM(wo.produced_qty) / SUM(wo.planned_qty) * 100 ELSE 0 END AS yield_percent
        FROM work_orders wo JOIN items i ON i.id = wo.item_id
        WHERE {where.replace("status", "wo.status").replace("item_id", "wo.item_id").replace("completed_at", "wo.completed_at")}
        GROUP BY i.sku, i.name ORDER BY yield_percent ASC
        """,
        tuple(params),
    )
    return {"summary": summary or {}, "trend": trend, "items": items}


def load_order_fulfillment(date_from: date | None = None, date_to: date | None = None) -> dict[str, Any]:
    conditions = ["po.status <> 'CANCELLED'"]
    params: list[Any] = []
    if date_from:
        params.append(date_from)
        conditions.append("po.created_at::date >= %s")
    if date_to:
        params.append(date_to)
        conditions.append("po.created_at::date <= %s")
    where = " AND ".join(conditions)
    purchase_summary = fetch_one(
        f"""
        SELECT COUNT(DISTINCT po.id)::int AS purchase_orders,
               COALESCE(SUM(DISTINCT po.total_amount), 0) AS purchase_value,
               COALESCE(SUM(pol.ordered_qty), 0) AS ordered_qty,
               COALESCE(SUM(pol.received_qty), 0) AS received_qty,
               CASE WHEN SUM(pol.ordered_qty) > 0 THEN SUM(pol.received_qty) / SUM(pol.ordered_qty) * 100 ELSE 0 END AS fill_rate
        FROM purchase_orders po LEFT JOIN purchase_order_lines pol ON pol.po_id = po.id
        WHERE {where}
        """,
        tuple(params),
    )
    dispatch_conditions = ["1=1"]
    dispatch_params: list[Any] = []
    if date_from:
        dispatch_params.append(date_from)
        dispatch_conditions.append("created_at::date >= %s")
    if date_to:
        dispatch_params.append(date_to)
        dispatch_conditions.append("created_at::date <= %s")
    dispatch_where = " AND ".join(dispatch_conditions)
    dispatch_summary = fetch_one(
        f"""
        SELECT COUNT(*)::int AS dispatches,
               COUNT(*) FILTER (WHERE status IN ('SHIPPED', 'DELIVERED'))::int AS shipped,
               COUNT(*) FILTER (WHERE status = 'DELIVERED')::int AS delivered,
               AVG(EXTRACT(EPOCH FROM (shipped_at - created_at)) / 3600) AS avg_hours_to_ship,
               AVG(EXTRACT(EPOCH FROM (delivered_at - shipped_at)) / 86400) AS avg_days_to_deliver
        FROM dispatches WHERE {dispatch_where}
        """,
        tuple(dispatch_params),
    )
    status_breakdown = fetch_all(
        f"""
        SELECT status, COUNT(*)::int AS count
        FROM purchase_orders po WHERE {where} GROUP BY status ORDER BY status
        """,
        tuple(params),
    )
    return {
        "purchaseSummary": purchase_summary or {},
        "dispatchSummary": dispatch_summary or {},
        "purchaseStatusBreakdown": status_breakdown,
    }


def load_downtime(date_from: date | None = None, date_to: date | None = None) -> dict[str, Any]:
    params: list[Any] = []
    date_conditions = ""
    if date_from:
        params.append(date_from)
        date_conditions += " AND e.created_at::date >= %s"
    if date_to:
        params.append(date_to)
        date_conditions += " AND e.created_at::date <= %s"
    events = fetch_all(
        f"""
        WITH ordered AS (
          SELECT e.work_order_id, wo.wo_number, e.status, e.note, e.created_at,
                 LEAD(e.created_at) OVER (PARTITION BY e.work_order_id ORDER BY e.created_at) AS next_at,
                 LEAD(e.status) OVER (PARTITION BY e.work_order_id ORDER BY e.created_at) AS next_status,
                 wo.status AS current_status
          FROM work_order_events e
          JOIN work_orders wo ON wo.id = e.work_order_id
          WHERE 1=1 {date_conditions}
        )
        SELECT wo_number, note AS reason, created_at AS started_at,
               next_at, next_status,
               EXTRACT(EPOCH FROM (COALESCE(next_at, now()) - created_at)) / 60 AS duration_minutes
        FROM ordered
        WHERE status = 'ON_HOLD'
          AND (next_at IS NOT NULL OR current_status = 'ON_HOLD')
        ORDER BY duration_minutes DESC
        LIMIT 100
        """,
        tuple(params),
    )
    grouped: dict[str, dict[str, float]] = {}
    for event in events:
        reason = event.get("reason") or "Unspecified"
        bucket = grouped.setdefault(reason, {"events": 0, "minutes": 0.0})
        bucket["events"] += 1
        bucket["minutes"] += float(event.get("duration_minutes") or 0)
    return {
        "events": [
            {
                **event,
                "duration_minutes": round(float(event.get("duration_minutes") or 0), 1),
            }
            for event in events
        ],
        "byReason": [
            {
                "reason": reason,
                "events": int(values["events"]),
                "total_minutes": round(values["minutes"], 1),
            }
            for reason, values in sorted(grouped.items(), key=lambda item: -item[1]["minutes"])
        ],
        "totalMinutes": round(sum(float(e.get("duration_minutes") or 0) for e in events), 1),
    }


def load_shortages() -> list[dict[str, Any]]:
    return fetch_all(
        """
        SELECT i.id, i.sku, i.name, i.uom, i.reorder_point, i.safety_stock,
               i.lead_time_days, i.standard_cost,
               COALESCE(SUM(v.on_hand), 0) AS on_hand,
               COALESCE(SUM(v.held_qty), 0) AS held_qty,
               COALESCE(SUM(v.reserved_qty), 0) AS reserved_qty,
               COALESCE(SUM(v.available), 0) AS available,
               GREATEST(i.reorder_point - COALESCE(SUM(v.available), 0), 0) AS deficit
        FROM items i
        LEFT JOIN v_stock_available v ON v.item_id = i.id
        WHERE i.status = 'ACTIVE'
        GROUP BY i.id
        HAVING COALESCE(SUM(v.available), 0) < i.reorder_point
        ORDER BY deficit DESC, i.sku
        LIMIT 200
        """
    )
