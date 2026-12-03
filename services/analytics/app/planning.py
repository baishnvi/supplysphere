"""Pure planning algorithms.

The functions in this module deliberately do not touch the database. Every input is a
plain dictionary or dataclass, which keeps the MRP explosion, capacity plan and demand
forecast deterministic and directly unit-testable.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Any


MAX_BOM_DEPTH = 12
EPSILON = 1e-9


def _number(value: Any, default: float = 0.0) -> float:
    if value is None:
        return default
    if isinstance(value, Decimal):
        return float(value)
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def round_qty(value: float, places: int = 4) -> float:
    quantizer = Decimal("1").scaleb(-places)
    return float(Decimal(str(value)).quantize(quantizer, rounding=ROUND_HALF_UP))


def _conversion_key(item_id: str, from_uom: str, to_uom: str) -> tuple[str, str, str]:
    return (item_id, from_uom.upper(), to_uom.upper())


def convert_quantity(
    quantity: float,
    from_uom: str,
    to_uom: str,
    item_id: str,
    conversions: dict[tuple[str, str, str], float],
) -> float | None:
    """Convert between item units using the configured conversion table.

    Identity conversion always works. A missing conversion returns ``None`` instead of
    silently assuming 1:1, because wrong units would corrupt material reservations.
    """
    source = from_uom.upper()
    target = to_uom.upper()
    if source == target:
        return quantity
    direct = conversions.get(_conversion_key(item_id, source, target))
    if direct is not None and direct > 0:
        return quantity * direct
    inverse = conversions.get(_conversion_key(item_id, target, source))
    if inverse is not None and inverse > 0:
        return quantity / inverse
    return None


@dataclass
class Demand:
    item_id: str
    quantity: float
    due_date: date
    priority: int = 3
    reference: str | None = None


@dataclass
class BomLine:
    component_item_id: str
    quantity_per: float
    uom: str
    scrap_percent: float = 0.0


@dataclass
class Bom:
    item_id: str
    output_qty: float
    output_uom: str
    lines: list[BomLine] = field(default_factory=list)


@dataclass
class Item:
    id: str
    sku: str
    name: str
    uom: str
    item_type: str
    standard_cost: float
    reorder_point: float
    safety_stock: float
    lead_time_days: int


@dataclass
class GrossRequirement:
    quantity: float
    due_date: date
    sources: list[str] = field(default_factory=list)


class MrpExplosion:
    """Explodes demand through active bills of materials with unit conversion."""

    def __init__(
        self,
        items: dict[str, Item],
        boms: dict[str, Bom],
        conversions: dict[tuple[str, str, str], float],
        *,
        include_work_orders: bool,
        due_dates: dict[str, date] | None = None,
        max_depth: int = MAX_BOM_DEPTH,
    ) -> None:
        self.items = items
        self.boms = boms
        self.conversions = conversions
        self.include_work_orders = include_work_orders
        self.due_dates = due_dates or {}
        self.max_depth = max_depth
        self.gross: dict[str, GrossRequirement] = {}
        self.assumptions: list[dict[str, str]] = []
        self.errors: list[str] = []

    def add(self, demand: Demand) -> None:
        self._explode(demand.item_id, demand.quantity, demand.due_date, 0, [demand.item_id], "demand")

    def _record(self, item_id: str, quantity: float, due_date: date, source: str) -> None:
        current = self.gross.get(item_id)
        if current is None:
            self.gross[item_id] = GrossRequirement(quantity=quantity, due_date=due_date, sources=[source])
            return
        current.quantity += quantity
        current.sources.append(source)
        if due_date < current.due_date:
            current.due_date = due_date

    def _explode(
        self,
        item_id: str,
        quantity: float,
        due_date: date,
        depth: int,
        path: list[str],
        source: str,
    ) -> None:
        if quantity <= EPSILON:
            return
        if depth > self.max_depth:
            self.errors.append(f"BOM explosion exceeded {self.max_depth} levels at item {item_id}")
            return
        bom = self.boms.get(item_id)
        if bom is None:
            self._record(item_id, quantity, due_date, source)
            return
        if len(bom.lines) == 0:
            self._record(item_id, quantity, due_date, source)
            return
        item = self.items.get(item_id)
        if item is None:
            self.errors.append(f"Item {item_id} referenced by a bill of materials does not exist")
            return
        # Explode in the BOM output UOM. Convert the requested quantity when needed.
        converted = convert_quantity(quantity, item.uom, bom.output_uom, item_id, self.conversions)
        if converted is None:
            self.errors.append(
                f"Missing unit conversion for {item.sku} from {item.uom} to {bom.output_uom}"
            )
            self._record(item_id, quantity, due_date, source)
            return
        if bom.output_qty <= 0:
            self.errors.append(f"Bill of materials for {item.sku} has a non-positive output quantity")
            return
        runs = converted / bom.output_qty
        for line in bom.lines:
            component = self.items.get(line.component_item_id)
            if component is None:
                self.errors.append(f"Component {line.component_item_id} is not a known item")
                continue
            if line.component_item_id in path:
                self.errors.append(
                    f"Circular bill of materials detected for {component.sku}: "
                    + " -> ".join(path + [line.component_item_id])
                )
                continue
            per_run = convert_quantity(
                line.quantity_per, line.uom, component.uom, component.id, self.conversions
            )
            if per_run is None:
                self.errors.append(
                    f"Missing unit conversion for {component.sku} from {line.uom} to {component.uom}"
                )
                continue
            scrap_multiplier = 1 + max(_number(line.scrap_percent), 0) / 100
            required = runs * per_run * scrap_multiplier
            self._explode(
                component.id,
                required,
                due_date,
                depth + 1,
                path + [component.id],
                f"{item.sku} x{round_qty(runs, 4)}",
            )

    def requirements(
        self,
        on_hand: dict[str, float],
        on_order: dict[str, float],
        safety_stock_factor: float,
        *,
        today: date | None = None,
    ) -> list[dict[str, Any]]:
        today = today or date.today()
        rows: list[dict[str, Any]] = []
        for item_id, requirement in self.gross.items():
            item = self.items.get(item_id)
            if item is None:
                continue
            safety_target = max(item.safety_stock, 0) * max(safety_stock_factor, 0)
            available_inventory = max(on_hand.get(item_id, 0.0), 0.0)
            incoming = max(on_order.get(item_id, 0.0), 0.0)
            net = requirement.quantity + safety_target - available_inventory - incoming
            net = max(net, 0.0)
            # Shortage is the uncovered part of gross demand; safety stock drives the
            # suggested order quantity but is not itself a production shortage.
            shortage = max(requirement.quantity - available_inventory - incoming, 0.0)
            order_date = requirement.due_date - timedelta(days=max(int(item.lead_time_days), 0))
            if order_date < today:
                order_date = today
            rows.append(
                {
                    "item_id": item_id,
                    "sku": item.sku,
                    "name": item.name,
                    "uom": item.uom,
                    "item_type": item.item_type,
                    "gross_requirement": round_qty(requirement.quantity),
                    "on_hand": round_qty(available_inventory),
                    "on_order": round_qty(incoming),
                    "safety_target": round_qty(safety_target),
                    "reorder_point": round_qty(item.reorder_point),
                    "net_requirement": round_qty(net),
                    "shortage": round_qty(shortage),
                    "suggested_order_qty": round_qty(max(net, 0.0)),
                    "suggested_order_date": order_date,
                    "lead_time_days": int(item.lead_time_days),
                    "unit_cost": round_qty(item.standard_cost, 2),
                    "shortage_value": round_qty(max(net, 0.0) * item.standard_cost, 2),
                    "due_date": requirement.due_date,
                    "sources": sorted(set(requirement.sources)),
                }
            )
        rows.sort(key=lambda row: (-row["shortage"], row["sku"]))
        return rows


def plan_mrp(
    demand_lines: list[dict[str, Any]],
    items: list[dict[str, Any]],
    boms: list[dict[str, Any]],
    conversions: list[dict[str, Any]],
    on_hand: dict[str, float],
    on_order: dict[str, float],
    draft_work_orders: list[dict[str, Any]],
    *,
    safety_stock_factor: float,
    include_work_orders: bool,
    today: date | None = None,
) -> dict[str, Any]:
    item_map = {
        str(row["id"]): Item(
            id=str(row["id"]),
            sku=str(row.get("sku") or ""),
            name=str(row.get("name") or ""),
            uom=str(row.get("uom") or "PCS"),
            item_type=str(row.get("item_type") or "RAW_MATERIAL"),
            standard_cost=_number(row.get("standard_cost")),
            reorder_point=_number(row.get("reorder_point")),
            safety_stock=_number(row.get("safety_stock")),
            lead_time_days=int(_number(row.get("lead_time_days"))),
        )
        for row in items
    }
    conversion_map: dict[tuple[str, str, str], float] = {}
    for row in conversions:
        factor = _number(row.get("factor"))
        if factor > 0:
            conversion_map[_conversion_key(str(row["item_id"]), str(row["from_uom"]), str(row["to_uom"]))] = factor
    bom_map: dict[str, Bom] = {}
    for row in boms:
        lines = [
            BomLine(
                component_item_id=str(line["component_item_id"]),
                quantity_per=_number(line.get("quantity_per")),
                uom=str(line.get("uom") or "PCS"),
                scrap_percent=_number(line.get("scrap_percent")),
            )
            for line in (row.get("lines") or [])
        ]
        bom_map[str(row["item_id"])] = Bom(
            item_id=str(row["item_id"]),
            output_qty=_number(row.get("output_qty"), 1) or 1,
            output_uom=str(row.get("output_uom") or "PCS"),
            lines=lines,
        )

    explosion = MrpExplosion(
        item_map,
        bom_map,
        conversion_map,
        include_work_orders=include_work_orders,
    )
    for line in demand_lines:
        explosion.add(
            Demand(
                item_id=str(line["item_id"]),
                quantity=_number(line.get("quantity")),
                due_date=line["due_date"],
                priority=int(line.get("priority") or 3),
                reference=line.get("reference"),
            )
        )
    if include_work_orders:
        for work_order in draft_work_orders:
            item_id = str(work_order["item_id"])
            quantity = _number(work_order.get("remaining_qty", work_order.get("planned_qty")))
            due = work_order.get("due_date") or (today or date.today())
            if quantity > 0 and item_id in item_map:
                explosion.add(
                    Demand(
                        item_id=item_id,
                        quantity=quantity,
                        due_date=due,
                        reference=str(work_order.get("wo_number") or "work-order"),
                    )
                )

    requirements = explosion.requirements(on_hand, on_order, safety_stock_factor, today=today)
    shortages = [row for row in requirements if row["shortage"] > EPSILON or row["net_requirement"] > EPSILON]
    total_shortage_value = sum(row["shortage_value"] for row in shortages)
    assumptions = [
        {"code": "BOM_EXPLOSION", "description": "Active BOM versions are exploded with scrap percentages."},
        {"code": "UNIT_CONVERSION", "description": "Only explicitly configured unit conversions are applied."},
        {
            "code": "SUPPLY",
            "description": "On-hand excludes quality holds and active reservations; approved open POs count as incoming.",
        },
        {
            "code": "WORK_ORDERS",
            "description": "Draft work orders are included as dependent demand when requested.",
        },
    ]
    return {
        "requirements": [
            {key: value for key, value in row.items() if key != "due_date"} for row in requirements
        ],
        "draft_work_orders_included": len(draft_work_orders),
        "shortages": [
            {key: value for key, value in row.items() if key != "due_date"} for row in shortages
        ],
        "assumptions": assumptions,
        "errors": explosion.errors,
        "summary": {
            "requirementLines": len(requirements),
            "shortageLines": len(shortages),
            "totalShortageValue": round_qty(total_shortage_value, 2),
            "itemsExploded": len(explosion.gross),
            "bomsUsed": len(bom_map),
            "draftWorkOrdersIncluded": len(draft_work_orders),
        },
    }


def plan_capacity(
    work_orders: list[dict[str, Any]],
    *,
    plant_daily_capacity: int,
    weeks: int = 8,
    today: date | None = None,
) -> list[dict[str, Any]]:
    today = today or date.today()
    week_capacity = max(plant_daily_capacity, 0) * 5
    start = today - timedelta(days=today.weekday())
    buckets: dict[date, dict[str, float]] = {}
    for offset in range(max(weeks, 1)):
        week_start = start + timedelta(days=offset * 7)
        buckets[week_start] = {"planned_units": 0.0, "work_order_count": 0}
    for order in work_orders:
        raw_week = order.get("week_start") or today
        if isinstance(raw_week, str):
            raw_week = date.fromisoformat(raw_week)
        week_start = raw_week - timedelta(days=raw_week.weekday())
        bucket = buckets.get(week_start)
        if bucket is None:
            continue
        bucket["planned_units"] += _number(order.get("planned_units"))
        bucket["work_order_count"] += int(_number(order.get("work_order_count")))
    rows = []
    for week_start in sorted(buckets):
        bucket = buckets[week_start]
        utilization = (bucket["planned_units"] / week_capacity * 100) if week_capacity > 0 else 0.0
        rows.append(
            {
                "week_start": week_start,
                "planned_units": round_qty(bucket["planned_units"]),
                "capacity_units": round_qty(week_capacity),
                "utilization_percent": round_qty(utilization, 2),
                "overloaded": utilization > 100,
                "work_order_count": bucket["work_order_count"],
                "available_units": round_qty(max(week_capacity - bucket["planned_units"], 0)),
            }
        )
    return rows


def _next_period(period: str) -> str:
    year, month = period.split("-")
    value = int(year) * 12 + int(month) - 1 + 1
    return f"{value // 12:04d}-{value % 12 + 1:02d}"


def forecast_demand(
    history: list[dict[str, Any]],
    *,
    periods: int,
    method: str,
) -> dict[str, Any]:
    points = [(str(row["period"]), _number(row.get("quantity"))) for row in history]
    points = [point for point in points if point[0]]
    if not points:
        return {"history": [], "forecast": [], "mape_percent": None}
    if len(points) > 500:
        points = points[-500:]
    values = [quantity for _, quantity in points]
    forecast: list[tuple[str, float]] = []
    last_period = points[-1][0]
    window = 3
    alpha = 0.3
    smoothed = values[0]
    fitted: list[float] = []
    for value in values:
        fitted.append(smoothed)
        smoothed = alpha * value + (1 - alpha) * smoothed
    for _ in range(max(periods, 1)):
        if method == "exponential_smoothing":
            predicted = smoothed
            smoothed = alpha * predicted + (1 - alpha) * smoothed
        else:
            window_values = values[-window:] if len(values) >= window else values
            predicted = sum(window_values) / len(window_values)
            values = values + [predicted]
        last_period = _next_period(last_period)
        forecast.append((last_period, max(predicted, 0.0)))
    actual = [value for value in values[: len(points)] if value > 0]
    if actual and method == "exponential_smoothing":
        errors = [
            abs(actual_value - fitted[index]) / actual_value * 100
            for index, actual_value in enumerate(actual)
            if fitted[index] > 0
        ]
        mape = sum(errors) / len(errors) if errors else None
    else:
        mape = None
    return {
        "history": [{"period": period, "quantity": round_qty(quantity)} for period, quantity in points],
        "forecast": [{"period": period, "quantity": round_qty(quantity)} for period, quantity in forecast],
        "mape_percent": round_qty(mape, 2) if mape is not None else None,
    }
