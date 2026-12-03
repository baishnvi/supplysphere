"""Application services that bind database rows to the pure planning engine."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timezone
from typing import Any

from . import repositories as repo
from .models import ForecastRequest, MrpRequest
from .planning import forecast_demand, plan_capacity, plan_mrp, round_qty


def _group_on_hand(rows: list[dict[str, Any]]) -> dict[str, float]:
    totals: dict[str, float] = defaultdict(float)
    for row in rows:
        totals[str(row["id"])] += float(row.get("on_hand") or 0)
    return totals


def build_mrp(payload: MrpRequest, *, today: date | None = None) -> dict[str, Any]:
    today = today or date.today()
    horizon_end = today.fromordinal(today.toordinal() + payload.horizon_days)

    warehouse_id = payload.warehouse_id
    items = repo.load_items(warehouse_id)
    on_hand = _group_on_hand(items)
    on_order = {str(row["item_id"]): float(row.get("on_order") or 0) for row in repo.load_on_order()}
    boms = repo.load_active_boms()
    conversions = repo.load_unit_conversions()
    work_orders = repo.load_draft_work_orders(warehouse_id) if payload.include_work_orders else []

    demand = []
    for line in payload.demand:
        if line.due_date > horizon_end:
            continue
        demand.append(
            {
                "item_id": str(line.item_id),
                "quantity": line.quantity,
                "due_date": line.due_date,
                "priority": line.priority,
                "reference": line.reference,
            }
        )
    # Draft work orders become dependent demand only when they are inside the horizon.
    filtered_work_orders = [
        order
        for order in work_orders
        if (order.get("due_date") or today) <= horizon_end
        and float(order.get("remaining_qty") or 0) > 0
    ]

    result = plan_mrp(
        demand,
        items,
        boms,
        conversions,
        on_hand,
        on_order,
        filtered_work_orders,
        safety_stock_factor=payload.safety_stock_factor,
        include_work_orders=payload.include_work_orders,
        today=today,
    )
    capacity = plan_capacity(
        repo.load_capacity_work_orders(payload.horizon_days),
        plant_daily_capacity=_plant_capacity(),
        weeks=max((payload.horizon_days + 6) // 7, 1),
        today=today,
    )
    result.update(
        {
            "generated_at": datetime.now(tz=timezone.utc),
            "horizon_days": payload.horizon_days,
            "safety_stock_factor": payload.safety_stock_factor,
            "capacity": capacity,
        }
    )
    result["summary"]["horizonDays"] = payload.horizon_days
    result["summary"]["draftWorkOrdersIncluded"] = len(filtered_work_orders)
    return result


def _plant_capacity() -> int:
    from .config import get_settings

    return max(get_settings().plant_daily_capacity, 0)


def build_forecast(payload: ForecastRequest) -> dict[str, Any]:
    history = repo.load_production_history(payload.item_id, months=18)
    result = forecast_demand(history, periods=payload.periods, method=payload.method)
    return {
        "item_id": str(payload.item_id) if payload.item_id else None,
        "method": payload.method,
        "history": result["history"],
        "forecast": result["forecast"],
        "baseline_note": (
            "Moving average uses the last three completed months. Exponential smoothing "
            "uses alpha=0.3. Forecasts are a planning baseline, not a commitment."
        ),
        "mape_percent": result["mape_percent"],
    }


def build_capacity(weeks: int = 8, warehouse_id=None) -> dict[str, Any]:
    horizon_days = max(weeks, 1) * 7
    rows = plan_capacity(
        repo.load_capacity_work_orders(horizon_days),
        plant_daily_capacity=_plant_capacity(),
        weeks=weeks,
    )
    return {
        "weeks": [
            {**row, "week_start": row["week_start"].isoformat()} for row in rows
        ],
        "dailyCapacity": _plant_capacity(),
        "summary": {
            "weeks": len(rows),
            "overloadedWeeks": sum(1 for row in rows if row["overloaded"]),
            "averageUtilization": round_qty(
                sum(row["utilization_percent"] for row in rows) / len(rows), 2
            )
            if rows
            else 0,
        },
    }


def supplier_performance(supplier_id=None, date_from=None, date_to=None) -> list[dict[str, Any]]:
    rows = repo.load_supplier_performance(supplier_id, date_from, date_to)
    result = []
    for row in rows:
        score = float(row.get("score") or 0)
        band = (
            "EXCELLENT"
            if score >= 85
            else "STRONG"
            if score >= 70
            else "WATCH"
            if score >= 55
            else "POOR"
        )
        result.append(
            {
                "supplier_id": str(row["supplier_id"]),
                "supplier_name": row["supplier_name"],
                "purchase_orders": int(row.get("purchase_orders") or 0),
                "purchase_value": round_qty(float(row.get("purchase_value") or 0), 2),
                "on_time_rate": round_qty(float(row.get("on_time_rate") or 0) * 100, 2),
                "quality_pass_rate": round_qty(float(row.get("quality_pass_rate") or 0) * 100, 2),
                "fill_rate": round_qty(float(row.get("fill_rate") or 0) * 100, 2),
                "average_lead_time_days": round_qty(float(row["lead_time_days"]), 1)
                if row.get("lead_time_days") is not None
                else None,
                "score": round_qty(score, 2),
                "band": band,
            }
        )
    return result


def inventory_aging(warehouse_id=None) -> dict[str, Any]:
    buckets = repo.load_inventory_aging(warehouse_id)
    lots = repo.load_aging_lots(warehouse_id)
    return {
        "buckets": [
            {
                "bucket": row["bucket"],
                "batch_count": int(row.get("batch_count") or 0),
                "quantity": round_qty(float(row.get("quantity") or 0)),
                "value": round_qty(float(row.get("value") or 0), 2),
            }
            for row in buckets
        ],
        "oldestLots": [
            {
                "batchNumber": row["batch_number"],
                "sku": row["sku"],
                "itemName": row["item_name"],
                "uom": row["uom"],
                "warehouseName": row["warehouse_name"],
                "quantity": round_qty(float(row.get("quantity") or 0)),
                "ageDays": int(row.get("age_days") or 0),
                "value": round_qty(float(row.get("value") or 0), 2),
            }
            for row in lots
        ],
        "totalValue": round_qty(sum(float(row.get("value") or 0) for row in buckets), 2),
    }


def production_yield(item_id=None, date_from=None, date_to=None) -> dict[str, Any]:
    payload = repo.load_production_yield(item_id, date_from, date_to)
    summary = payload.get("summary") or {}
    return {
        "summary": {
            "completedOrders": int(summary.get("completed_orders") or 0),
            "plannedQty": round_qty(float(summary.get("planned_qty") or 0)),
            "producedQty": round_qty(float(summary.get("produced_qty") or 0)),
            "scrapQty": round_qty(float(summary.get("scrap_qty") or 0)),
            "yieldPercent": round_qty(float(summary.get("yield_percent") or 0), 2),
        },
        "trend": [
            {
                "period": row["period"],
                "orders": int(row.get("orders") or 0),
                "plannedQty": round_qty(float(row.get("planned_qty") or 0)),
                "producedQty": round_qty(float(row.get("produced_qty") or 0)),
                "yieldPercent": round_qty(float(row.get("yield_percent") or 0), 2),
            }
            for row in payload.get("trend", [])
        ],
        "items": [
            {
                "sku": row["sku"],
                "itemName": row["item_name"],
                "orders": int(row.get("orders") or 0),
                "plannedQty": round_qty(float(row.get("planned_qty") or 0)),
                "producedQty": round_qty(float(row.get("produced_qty") or 0)),
                "yieldPercent": round_qty(float(row.get("yield_percent") or 0), 2),
            }
            for row in payload.get("items", [])
        ],
    }


def order_fulfillment(date_from=None, date_to=None) -> dict[str, Any]:
    payload = repo.load_order_fulfillment(date_from, date_to)
    purchase = payload.get("purchaseSummary") or {}
    dispatch = payload.get("dispatchSummary") or {}
    return {
        "purchaseSummary": {
            "purchaseOrders": int(purchase.get("purchase_orders") or 0),
            "purchaseValue": round_qty(float(purchase.get("purchase_value") or 0), 2),
            "orderedQty": round_qty(float(purchase.get("ordered_qty") or 0)),
            "receivedQty": round_qty(float(purchase.get("received_qty") or 0)),
            "fillRate": round_qty(float(purchase.get("fill_rate") or 0), 2),
        },
        "dispatchSummary": {
            "dispatches": int(dispatch.get("dispatches") or 0),
            "shipped": int(dispatch.get("shipped") or 0),
            "delivered": int(dispatch.get("delivered") or 0),
            "averageHoursToShip": round_qty(float(dispatch.get("avg_hours_to_ship") or 0), 2),
            "averageDaysToDeliver": round_qty(float(dispatch.get("avg_days_to_deliver") or 0), 2),
        },
        "purchaseStatusBreakdown": [
            {"status": row["status"], "count": int(row.get("count") or 0)}
            for row in payload.get("purchaseStatusBreakdown", [])
        ],
    }


def downtime(date_from=None, date_to=None) -> dict[str, Any]:
    payload = repo.load_downtime(date_from, date_to)
    return {
        "events": [
            {
                "workOrderNumber": event.get("wo_number"),
                "reason": event.get("reason"),
                "startedAt": event.get("started_at").isoformat()
                if isinstance(event.get("started_at"), datetime)
                else event.get("started_at"),
                "durationMinutes": round_qty(float(event.get("duration_minutes") or 0), 1),
            }
            for event in payload.get("events", [])
        ],
        "byReason": payload.get("byReason", []),
        "totalMinutes": payload.get("totalMinutes", 0),
    }


def shortages() -> list[dict[str, Any]]:
    return [
        {
            "itemId": str(row["id"]),
            "sku": row["sku"],
            "name": row["name"],
            "uom": row["uom"],
            "onHand": round_qty(float(row.get("on_hand") or 0)),
            "held": round_qty(float(row.get("held_qty") or 0)),
            "reserved": round_qty(float(row.get("reserved_qty") or 0)),
            "available": round_qty(float(row.get("available") or 0)),
            "reorderPoint": round_qty(float(row.get("reorder_point") or 0)),
            "deficit": round_qty(float(row.get("deficit") or 0)),
            "leadTimeDays": int(row.get("lead_time_days") or 0),
            "valueAtRisk": round_qty(float(row.get("deficit") or 0) * float(row.get("standard_cost") or 0), 2),
        }
        for row in repo.load_shortages()
    ]
