"""FastAPI entrypoint for the SupplySphere planning and analytics service."""

from __future__ import annotations

import json
import logging
import time
import uuid
from datetime import date, datetime, timezone
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse

from . import __version__, services
from .config import get_settings
from .db import healthcheck
from .models import ForecastRequest, MrpRequest
from .security import require_service_token

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format='{"time":"%(asctime)s","level":"%(levelname)s","service":"%(name)s","message":"%(message)s"}',
)
logger = logging.getLogger(settings.service_name)

app = FastAPI(
    title="SupplySphere Planning & Analytics Service",
    version=__version__,
    description=(
        "Internal FastAPI service for MRP explosion, capacity planning, demand forecasting "
        "and read-only operational analytics. Express authenticates users and forwards "
        "requests with the internal service token."
    ),
    openapi_url="/openapi.json",
    docs_url="/docs",
    redoc_url="/redoc",
)

STARTED_AT = time.time()
METRICS: dict[tuple[str, str, int], int] = {}
IDEMPOTENCY_CACHE: dict[str, tuple[float, Any]] = {}
IDEMPOTENCY_TTL_SECONDS = 300


@app.middleware("http")
async def observability_middleware(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    started = time.perf_counter()
    response: Response
    try:
        response = await call_next(request)
    except Exception:  # pragma: no cover - exercised by the error handler
        duration_ms = (time.perf_counter() - started) * 1000
        logger.exception(
            json.dumps(
                {
                    "requestId": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status": 500,
                    "durationMs": round(duration_ms, 2),
                }
            )
        )
        raise
    duration_ms = (time.perf_counter() - started) * 1000
    route = request.scope.get("route")
    route_path = getattr(route, "path", request.url.path)
    key = (request.method, route_path, response.status_code)
    METRICS[key] = METRICS.get(key, 0) + 1
    response.headers["x-request-id"] = request_id
    response.headers["x-response-time-ms"] = f"{duration_ms:.1f}"
    logger.info(
        json.dumps(
            {
                "requestId": request_id,
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "durationMs": round(duration_ms, 2),
            }
        )
    )
    return response


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Request validation failed",
                "details": json.loads(json.dumps(exc.errors(), default=str)),
                "requestId": request.headers.get("x-request-id") or str(uuid.uuid4()),
            }
        },
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
    detail = exc.detail
    if isinstance(detail, dict):
        code = detail.get("code", "HTTP_ERROR")
        message = detail.get("message", str(detail))
    else:
        code = "UNAUTHORIZED" if exc.status_code == 401 else "REQUEST_FAILED"
        message = str(detail)
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": code,
                "message": message,
                "requestId": request.headers.get("x-request-id") or str(uuid.uuid4()),
            }
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled analytics error")
    return JSONResponse(
        status_code=500,
        content={
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "An unexpected error occurred in the planning service",
                "requestId": request.headers.get("x-request-id") or str(uuid.uuid4()),
            }
        },
    )


def _cached(key: str | None, request_id: str) -> JSONResponse | None:
    if not key:
        return None
    entry = IDEMPOTENCY_CACHE.get(key)
    if not entry:
        return None
    created, payload = entry
    if time.time() - created > IDEMPOTENCY_TTL_SECONDS:
        IDEMPOTENCY_CACHE.pop(key, None)
        return None
    response = JSONResponse(content=payload)
    response.headers["x-idempotent-replay"] = "true"
    response.headers["x-request-id"] = request_id
    return response


def _remember(key: str | None, payload: Any) -> None:
    if not key:
        return
    now = time.time()
    for cached_key, (created, _) in list(IDEMPOTENCY_CACHE.items()):
        if now - created > IDEMPOTENCY_TTL_SECONDS:
            IDEMPOTENCY_CACHE.pop(cached_key, None)
    IDEMPOTENCY_CACHE[key] = (now, payload)


@app.get("/health", tags=["operations"])
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": settings.service_name,
        "version": __version__,
        "uptimeSeconds": round(time.time() - STARTED_AT, 1),
        "timestamp": datetime.now(tz=timezone.utc).isoformat(),
    }


@app.get("/ready", tags=["operations"])
def ready() -> JSONResponse:
    try:
        database_up = healthcheck()
    except Exception:  # pragma: no cover - depends on infrastructure
        database_up = False
    body = {
        "status": "ready" if database_up else "not_ready",
        "database": "up" if database_up else "down",
        "timestamp": datetime.now(tz=timezone.utc).isoformat(),
    }
    return JSONResponse(content=body, status_code=200 if database_up else 503)


@app.get("/metrics", response_class=PlainTextResponse, tags=["operations"])
def metrics() -> str:
    lines = [
        "# HELP supplysphere_analytics_uptime_seconds Uptime in seconds",
        "# TYPE supplysphere_analytics_uptime_seconds gauge",
        f"supplysphere_analytics_uptime_seconds {time.time() - STARTED_AT:.1f}",
        "# HELP supplysphere_analytics_requests_total Requests by method, route and status",
        "# TYPE supplysphere_analytics_requests_total counter",
    ]
    for (method, route, code), count in sorted(METRICS.items()):
        lines.append(
            f'supplysphere_analytics_requests_total{{method="{method}",route="{route}",status="{code}"}} {count}'
        )
    return "\n".join(lines) + "\n"


@app.get(
    "/api/v1/analytics/supplier-performance",
    dependencies=[Depends(require_service_token)],
    tags=["analytics"],
)
def supplier_performance(
    supplierId: str | None = Query(default=None),
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=100),
):
    rows = services.supplier_performance(
        supplier_id=supplierId,
        date_from=from_,
        date_to=to,
    )
    return {"data": rows[:limit], "meta": {"count": len(rows[:limit])}}


@app.get(
    "/api/v1/analytics/inventory-aging",
    dependencies=[Depends(require_service_token)],
    tags=["analytics"],
)
def inventory_aging(warehouseId: str | None = Query(default=None)):
    return {"data": services.inventory_aging(warehouseId)}


@app.get(
    "/api/v1/analytics/production-yield",
    dependencies=[Depends(require_service_token)],
    tags=["analytics"],
)
def production_yield(
    itemId: str | None = Query(default=None),
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = Query(default=None),
):
    return {
        "data": services.production_yield(
            item_id=itemId,
            date_from=from_,
            date_to=to,
        )
    }


@app.get(
    "/api/v1/analytics/order-fulfillment",
    dependencies=[Depends(require_service_token)],
    tags=["analytics"],
)
def order_fulfillment(
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = Query(default=None),
):
    return {"data": services.order_fulfillment(date_from=from_, date_to=to)}


@app.get(
    "/api/v1/analytics/downtime",
    dependencies=[Depends(require_service_token)],
    tags=["analytics"],
)
def downtime(
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = Query(default=None),
):
    return {"data": services.downtime(date_from=from_, date_to=to)}


@app.get(
    "/api/v1/analytics/shortages",
    dependencies=[Depends(require_service_token)],
    tags=["analytics"],
)
def shortages():
    rows = services.shortages()
    return {"data": rows, "meta": {"count": len(rows)}}


@app.post(
    "/api/v1/planning/mrp",
    dependencies=[Depends(require_service_token)],
    tags=["planning"],
)
def mrp(payload: MrpRequest, request: Request):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    cached = _cached(request.headers.get("idempotency-key"), request_id)
    if cached is not None:
        return cached
    result = services.build_mrp(payload)
    body = {"data": result}
    _remember(request.headers.get("idempotency-key"), body)
    return body


@app.post(
    "/api/v1/planning/forecast",
    dependencies=[Depends(require_service_token)],
    tags=["planning"],
)
def forecast(payload: ForecastRequest, request: Request):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    cached = _cached(request.headers.get("idempotency-key"), request_id)
    if cached is not None:
        return cached
    body = {"data": services.build_forecast(payload)}
    _remember(request.headers.get("idempotency-key"), body)
    return body


@app.get(
    "/api/v1/planning/capacity",
    dependencies=[Depends(require_service_token)],
    tags=["planning"],
)
def capacity(
    weeks: int = Query(default=8, ge=1, le=52),
    warehouseId: str | None = Query(default=None),
):
    return {"data": services.build_capacity(weeks=weeks, warehouse_id=warehouseId)}
