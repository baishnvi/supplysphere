"""Read-only SQL integration checks for the analytics repositories.

These run against a migrated database and catch schema/typing mistakes that a
mocked service test cannot see. They are skipped automatically when no database
with the SupplySphere schema is reachable (for example in a unit-only CI job).
"""

from datetime import date

import pytest

from app import repositories
from app.db import fetch_one
from app.planning import plan_capacity


@pytest.fixture(scope="module", autouse=True)
def require_schema() -> None:
    try:
        row = fetch_one("SELECT to_regclass('public.stock_ledger') AS reg")
    except Exception as exc:  # pragma: no cover - environment dependent
        pytest.skip(f"analytics database is not reachable: {exc}")
    if not row or not row.get("reg"):
        pytest.skip("analytics database does not have the SupplySphere schema yet")


def test_inventory_aging_queries_execute_against_the_schema() -> None:
    buckets = repositories.load_inventory_aging()
    lots = repositories.load_aging_lots()

    assert isinstance(buckets, list)
    assert isinstance(lots, list)
    for bucket in buckets:
        assert {"bucket", "batch_count", "quantity", "value"} <= set(bucket)
    for lot in lots:
        assert {"batch_number", "sku", "quantity", "age_days", "value"} <= set(lot)


def test_remaining_read_models_execute_against_the_schema() -> None:
    assert isinstance(repositories.load_supplier_performance(), list)
    assert isinstance(repositories.load_shortages(), list)

    assert isinstance(repositories.load_production_yield(), dict)
    assert isinstance(repositories.load_order_fulfillment(), dict)
    assert isinstance(repositories.load_downtime(), dict)

    weeks = plan_capacity(
        repositories.load_capacity_work_orders(28),
        plant_daily_capacity=100,
        weeks=4,
        today=date.today(),
    )
    assert isinstance(weeks, list)


def test_forecast_history_is_ordered_and_numeric() -> None:
    history = repositories.load_production_history(months=12)
    assert isinstance(history, list)
    for point in history:
        assert isinstance(point["period"], (date, str))
        assert float(point["quantity"]) >= 0
    if len(history) >= 2:
        assert history[0]["period"] <= history[-1]["period"]
