import os

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("INTERNAL_SERVICE_TOKEN", "test-token-at-least-16-chars")
os.environ.setdefault("NODE_ENV", "test")
os.environ.setdefault("LOG_LEVEL", "warning")

from app.main import app  # noqa: E402  (environment must be set before import)
from app.planning import Bom, BomLine, Item  # noqa: E402


@pytest.fixture()
def client():
    with TestClient(app) as test_client:
        yield test_client


HEADERS = {"x-service-token": "test-token-at-least-16-chars"}


def test_health_endpoint_is_public(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.headers["x-request-id"]


def test_analytics_requires_service_token(client):
    unauthorised = client.get("/api/v1/analytics/shortages")
    assert unauthorised.status_code == 401
    assert unauthorised.json()["error"]["code"] == "INVALID_SERVICE_TOKEN"

    invalid = client.get("/api/v1/analytics/shortages", headers={"x-service-token": "wrong"})
    assert invalid.status_code == 401


def test_docs_and_openapi_are_available(client):
    schema = client.get("/openapi.json")
    assert schema.status_code == 200
    paths = schema.json()["paths"]
    assert "/api/v1/planning/mrp" in paths
    assert "/api/v1/analytics/supplier-performance" in paths


def test_mrp_validation_rejects_bad_payload(client):
    response = client.post(
        "/api/v1/planning/mrp",
        headers=HEADERS,
        json={"horizonDays": 0, "demand": [{"itemId": "not-a-uuid", "quantity": -1}]},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_mrp_camel_case_payload_and_idempotent_replay(client, monkeypatch):
    captured = {}

    def fake_build(payload, **kwargs):
        captured["payload"] = payload
        return {"summary": {"requirementLines": 0}, "requirements": [], "shortages": [], "capacity": []}

    monkeypatch.setattr("app.services.build_mrp", fake_build)
    payload = {
        "horizonDays": 14,
        "safetyStockFactor": 1.5,
        "includeWorkOrders": False,
        "demand": [
            {
                "itemId": "77777777-7777-4777-8777-777777777775",
                "quantity": 10,
                "dueDate": "2026-12-31",
            }
        ],
    }
    first = client.post(
        "/api/v1/planning/mrp",
        headers={**HEADERS, "idempotency-key": "mrp-test-1"},
        json=payload,
    )
    assert first.status_code == 200
    assert first.json()["data"]["summary"]["requirementLines"] == 0
    assert str(captured["payload"].safety_stock_factor) == "1.5"

    second = client.post(
        "/api/v1/planning/mrp",
        headers={**HEADERS, "idempotency-key": "mrp-test-1"},
        json=payload,
    )
    assert second.status_code == 200
    assert second.headers.get("x-idempotent-replay") == "true"


def test_forecast_endpoint_returns_envelope(client, monkeypatch):
    monkeypatch.setattr(
        "app.services.build_forecast",
        lambda payload: {"history": [], "forecast": [{"period": "2026-01", "quantity": 4}]},
    )
    response = client.post(
        "/api/v1/planning/forecast",
        headers=HEADERS,
        json={"periods": 1, "method": "moving_average"},
    )
    assert response.status_code == 200
    assert response.json()["data"]["forecast"][0]["quantity"] == 4


def test_capacity_endpoint_serialises_dates(client, monkeypatch):
    monkeypatch.setattr(
        "app.services.build_capacity",
        lambda weeks, warehouse_id=None: {"weeks": [], "dailyCapacity": 100, "summary": {"weeks": 0}},
    )
    response = client.get("/api/v1/planning/capacity?weeks=4", headers=HEADERS)
    assert response.status_code == 200
    assert response.json()["data"]["dailyCapacity"] == 100


def test_supplier_performance_filters_and_serialises(client, monkeypatch):
    from uuid import uuid4

    supplier_id = uuid4()

    def fake_performance(supplier_id=None, date_from=None, date_to=None):
        return [
            {
                "supplier_id": str(supplier_id),
                "supplier_name": "Bharat Metals",
                "purchase_orders": 3,
                "purchase_value": 1000,
                "on_time_rate": 90,
                "quality_pass_rate": 95,
                "fill_rate": 85,
                "average_lead_time_days": 7,
                "score": 88.5,
                "band": "EXCELLENT",
            }
        ]

    monkeypatch.setattr("app.services.supplier_performance", fake_performance)
    response = client.get(
        f"/api/v1/analytics/supplier-performance?supplierId={supplier_id}",
        headers=HEADERS,
    )
    assert response.status_code == 200
    assert response.json()["data"][0]["band"] == "EXCELLENT"


def test_supplier_performance_rejects_bad_date(client):
    response = client.get("/api/v1/analytics/supplier-performance?from=not-a-date", headers=HEADERS)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_shortages_and_aging_use_envelope(client, monkeypatch):
    monkeypatch.setattr("app.services.shortages", lambda: [{"sku": "RM-STEEL", "deficit": 10}])
    monkeypatch.setattr("app.services.inventory_aging", lambda warehouse_id=None: {"buckets": []})
    shortages = client.get("/api/v1/analytics/shortages", headers=HEADERS)
    assert shortages.status_code == 200
    assert shortages.json()["meta"]["count"] == 1
    aging = client.get("/api/v1/analytics/inventory-aging", headers=HEADERS)
    assert aging.status_code == 200
    assert aging.json()["data"]["buckets"] == []
