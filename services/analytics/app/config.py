from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=("../../.env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    node_env: str = "development"
    analytics_port: int = 8100
    database_url: str = (
        "postgresql://supplysphere:supplysphere_dev_password@localhost:5437/supplysphere"
    )
    internal_service_token: str = "local-internal-service-token-change-me"
    log_level: str = "info"
    plant_daily_capacity: int = 100
    mrp_default_horizon_days: int = 30
    analytics_cache_seconds: int = 30
    service_name: str = "supplysphere-analytics"


@lru_cache
def get_settings() -> Settings:
    return Settings()
