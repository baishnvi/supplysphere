from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel


class ApiModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )


class DemandLine(ApiModel):
    item_id: UUID
    quantity: float = Field(gt=0, le=1_000_000)
    due_date: date
    priority: int = Field(default=3, ge=1, le=5)
    reference: str | None = Field(default=None, max_length=100)


class MrpRequest(ApiModel):
    horizon_days: int = Field(default=30, ge=1, le=365)
    safety_stock_factor: float = Field(default=1.0, ge=0, le=5)
    include_work_orders: bool = True
    warehouse_id: UUID | None = None
    demand: list[DemandLine] = Field(default_factory=list, max_length=500)

    @field_validator("demand")
    @classmethod
    def unique_demand_items(cls, value: list[DemandLine]) -> list[DemandLine]:
        if len(value) > 500:
            raise ValueError("At most 500 demand lines are allowed")
        return value


class ForecastRequest(ApiModel):
    item_id: UUID | None = None
    periods: int = Field(default=6, ge=1, le=24)
    method: str = Field(
        default="moving_average",
        pattern="^(moving_average|exponential_smoothing)$",
    )


class MrpAssumption(BaseModel):
    code: str
    description: str


class MrpRequirement(BaseModel):
    item_id: UUID
    sku: str
    name: str
    uom: str
    item_type: str
    gross_requirement: float
    on_hand: float
    on_order: float
    safety_target: float
    reorder_point: float
    net_requirement: float
    shortage: float
    suggested_order_qty: float
    suggested_order_date: date
    lead_time_days: int
    unit_cost: float
    shortage_value: float
    sources: list[str]


class CapacityWeek(BaseModel):
    week_start: date
    planned_units: float
    capacity_units: float
    utilization_percent: float
    overloaded: bool
    work_order_count: int


class MrpResponse(BaseModel):
    generated_at: datetime
    horizon_days: int
    safety_stock_factor: float
    assumptions: list[MrpAssumption]
    requirements: list[MrpRequirement]
    shortages: list[MrpRequirement]
    capacity: list[CapacityWeek]
    summary: dict[str, Any]


class ForecastPoint(BaseModel):
    period: str
    quantity: float


class ForecastResponse(BaseModel):
    item_id: UUID | None
    method: str
    history: list[ForecastPoint]
    forecast: list[ForecastPoint]
    baseline_note: str
    mape_percent: float | None = None


class ServiceEnvelope(BaseModel):
    data: Any


class PaginationMeta(BaseModel):
    page: int = 1
    pageSize: int = 20
    total: int = 0
    totalPages: int = 1


class SupplierPerformanceRow(BaseModel):
    supplier_id: UUID
    supplier_name: str
    purchase_orders: int
    purchase_value: float
    on_time_rate: float
    quality_pass_rate: float
    fill_rate: float
    average_lead_time_days: float | None
    score: float
    band: Literal["EXCELLENT", "STRONG", "WATCH", "POOR"]
