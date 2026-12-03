from datetime import date, timedelta

import pytest

from app.planning import (
    Bom,
    BomLine,
    Demand,
    Item,
    MrpExplosion,
    convert_quantity,
    forecast_demand,
    plan_capacity,
    plan_mrp,
)


TODAY = date(2026, 1, 5)


def build_items() -> dict[str, Item]:
    return {
        "pump": Item("pump", "FG-PUMP", "Centrifugal Pump", "PCS", "FINISHED_GOOD", 450, 10, 5, 14),
        "steel": Item("steel", "RM-STEEL", "Steel Sheet", "KG", "RAW_MATERIAL", 5.5, 500, 200, 7),
        "bolt": Item("bolt", "COMP-BOLT", "M8 Bolt", "PCS", "COMPONENT", 0.8, 5000, 2000, 5),
        "box": Item("box", "PKG-BOX", "Carton", "PCS", "CONSUMABLE", 1.2, 200, 100, 4),
    }


def build_bom() -> dict[str, Bom]:
    return {
        "pump": Bom(
            "pump",
            1,
            "PCS",
            [
                BomLine("steel", 2.5, "KG", 2.0),
                BomLine("bolt", 0.08, "BOX", 1.0),
                BomLine("box", 1, "PCS", 0),
            ],
        )
    }


CONVERSIONS = {("bolt", "BOX", "PCS"): 100.0}


def test_unit_conversion_supports_direct_and_inverse_entries():
    assert convert_quantity(2, "BOX", "PCS", "bolt", CONVERSIONS) == pytest.approx(200)
    assert convert_quantity(200, "PCS", "BOX", "bolt", CONVERSIONS) == pytest.approx(2)
    assert convert_quantity(3, "KG", "KG", "steel", CONVERSIONS) == pytest.approx(3)
    assert convert_quantity(3, "KG", "BOX", "missing", CONVERSIONS) is None


def test_explosion_applies_scrap_and_unit_conversion():
    explosion = MrpExplosion(build_items(), build_bom(), CONVERSIONS, include_work_orders=True)
    explosion.add(Demand("pump", 10, TODAY + timedelta(days=10)))

    assert explosion.errors == []
    assert explosion.gross["steel"].quantity == pytest.approx(10 * 2.5 * 1.02)
    assert explosion.gross["bolt"].quantity == pytest.approx(10 * 0.08 * 100 * 1.01)
    assert explosion.gross["box"].quantity == pytest.approx(10)


def test_explosion_flags_missing_conversion_instead_of_assuming_one_to_one():
    conversions: dict = {}
    explosion = MrpExplosion(build_items(), build_bom(), conversions, include_work_orders=True)
    explosion.add(Demand("pump", 2, TODAY))
    assert any("Missing unit conversion" in error for error in explosion.errors)


def test_explosion_detects_circular_bom():
    items = build_items()
    boms = build_bom()
    boms["steel"] = Bom("steel", 1, "KG", [BomLine("pump", 1, "PCS")])
    explosion = MrpExplosion(items, boms, CONVERSIONS, include_work_orders=True)
    explosion.add(Demand("pump", 1, TODAY))
    assert any("Circular" in error for error in explosion.errors)


def test_requirements_net_against_stock_safety_and_open_orders():
    explosion = MrpExplosion(build_items(), build_bom(), CONVERSIONS, include_work_orders=True)
    explosion.add(Demand("pump", 10, TODAY + timedelta(days=20)))
    rows = explosion.requirements(
        on_hand={"steel": 10, "bolt": 0, "box": 50},
        on_order={"steel": 5},
        safety_stock_factor=1.0,
        today=TODAY,
    )
    by_sku = {row["sku"]: row for row in rows}
    # Steel: 25.5 gross + 200 safety - 10 on hand - 5 on order = 210.5 net.
    assert by_sku["RM-STEEL"]["net_requirement"] == pytest.approx(210.5)
    assert by_sku["RM-STEEL"]["shortage"] == pytest.approx(10.5)
    # Bolts: 80.8 gross + 2000 safety = 2080.8 net, serialised as PCS.
    assert by_sku["COMP-BOLT"]["net_requirement"] == pytest.approx(2080.8)
    assert by_sku["COMP-BOLT"]["uom"] == "PCS"
    # Cartons are covered by safety stock and on-hand.
    assert by_sku["PKG-BOX"]["net_requirement"] == pytest.approx(60)


def test_safety_stock_factor_scales_targets():
    explosion = MrpExplosion(build_items(), build_bom(), CONVERSIONS, include_work_orders=True)
    explosion.add(Demand("pump", 1, TODAY))
    rows = explosion.requirements({}, {}, safety_stock_factor=0, today=TODAY)
    steel = next(row for row in rows if row["sku"] == "RM-STEEL")
    assert steel["net_requirement"] == pytest.approx(2.55)
    assert steel["shortage"] == pytest.approx(2.55)


def test_plan_mrp_includes_draft_work_orders_and_capacity():
    items = [
        {
            "id": "pump",
            "sku": "FG-PUMP",
            "name": "Pump",
            "uom": "PCS",
            "item_type": "FINISHED_GOOD",
            "standard_cost": 450,
            "reorder_point": 10,
            "safety_stock": 5,
            "lead_time_days": 14,
        },
        {
            "id": "steel",
            "sku": "RM-STEEL",
            "name": "Steel",
            "uom": "KG",
            "item_type": "RAW_MATERIAL",
            "standard_cost": 5.5,
            "reorder_point": 500,
            "safety_stock": 200,
            "lead_time_days": 7,
        },
    ]
    boms = [
        {
            "item_id": "pump",
            "output_qty": 1,
            "output_uom": "PCS",
            "lines": [{"component_item_id": "steel", "quantity_per": 2, "uom": "KG", "scrap_percent": 0}],
        }
    ]
    result = plan_mrp(
        [{"item_id": "pump", "quantity": 5, "due_date": TODAY + timedelta(days=5)}],
        items,
        boms,
        [],
        {"pump": 0, "steel": 100},
        {},
        [{"item_id": "pump", "remaining_qty": 5, "due_date": TODAY + timedelta(days=5), "wo_number": "WO-1"}],
        safety_stock_factor=1,
        include_work_orders=True,
        today=TODAY,
    )
    assert result["summary"]["draftWorkOrdersIncluded"] == 1
    steel = next(row for row in result["requirements"] if row["sku"] == "RM-STEEL")
    assert steel["gross_requirement"] == pytest.approx(20)
    # The finished good is exploded, so only the purchased component is a requirement row.
    assert result["summary"]["requirementLines"] == 1


def test_capacity_groups_orders_by_week_and_flags_overload():
    weeks = plan_capacity(
        [
            {"week_start": TODAY, "planned_units": 400, "work_order_count": 2},
            {"week_start": TODAY, "planned_units": 200, "work_order_count": 1},
        ],
        plant_daily_capacity=100,
        weeks=4,
        today=TODAY,
    )
    assert len(weeks) == 4
    assert weeks[0]["planned_units"] == pytest.approx(600)
    assert weeks[0]["capacity_units"] == pytest.approx(500)
    assert weeks[0]["utilization_percent"] == pytest.approx(120)
    assert weeks[0]["overloaded"] is True
    assert weeks[1]["overloaded"] is False


def test_forecast_moving_average_produces_periods_and_ignores_negative():
    result = forecast_demand(
        [
            {"period": "2025-10", "quantity": 10},
            {"period": "2025-11", "quantity": 20},
            {"period": "2025-12", "quantity": 30},
        ],
        periods=3,
        method="moving_average",
    )
    assert [point["period"] for point in result["forecast"]] == ["2026-01", "2026-02", "2026-03"]
    assert result["forecast"][0]["quantity"] == pytest.approx(20)
    assert all(point["quantity"] >= 0 for point in result["forecast"])


def test_forecast_exponential_smoothing_reports_mape():
    result = forecast_demand(
        [{"period": f"2025-{month:02d}", "quantity": 10 * month} for month in range(1, 7)],
        periods=2,
        method="exponential_smoothing",
    )
    assert result["mape_percent"] is not None
    assert len(result["forecast"]) == 2
