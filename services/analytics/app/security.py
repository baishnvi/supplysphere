import hmac

from fastapi import Header, HTTPException, status

from .config import get_settings


def require_service_token(x_service_token: str | None = Header(default=None)) -> None:
    """Express authenticates end users; FastAPI only accepts the internal service credential."""
    expected = get_settings().internal_service_token
    if not expected or not x_service_token or not hmac.compare_digest(x_service_token, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_SERVICE_TOKEN", "message": "A valid service token is required"},
        )
