from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from .auth_firebase import upsert_firebase_user, verify_firebase_token
from .auth_local import decode_local_jwt
from .config import get_settings
from .db import get_db
from .models import User


@dataclass
class AuthPrincipal:
    user: User | None
    role: str
    source: str
    actor_label: str


def _extract_bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


def get_current_user(
    authorization: str | None = Header(default=None),
    x_client_source: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> User:
    token = _extract_bearer(authorization)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing bearer token")

    settings = get_settings()
    if settings.auth_mode == "firebase":
        try:
            decoded = verify_firebase_token(token)
        except Exception as exc:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=f"Invalid Firebase token: {exc}") from exc
        return upsert_firebase_user(decoded, db)

    user = decode_local_jwt(token, db)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired local token")
    return user


def require_role(*allowed_roles: str) -> Callable[[User], User]:
    def _dep(user: User = Depends(get_current_user)) -> User:
        if user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role {user.role} lacks required permission ({', '.join(allowed_roles)})",
            )
        return user

    return _dep


def get_ingest_principal(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
    x_client_source: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> AuthPrincipal:
    """Authenticate either a machine API key (source=API) or a signed-in user (MANUAL or DEVICE)."""
    settings = get_settings()
    if x_api_key:
        if x_api_key in {settings.ingest_api_key, settings.sim_api_key}:
            src = "SIMULATED" if x_api_key == settings.sim_api_key else "API"
            return AuthPrincipal(user=None, role="OPERATOR", source=src, actor_label="API Client")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key")

    user = get_current_user(authorization=authorization, x_client_source=x_client_source, db=db)
    if user.role not in {"ADMIN", "OPERATOR"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="VIEWER cannot ingest events or telemetry")
    src = "DEVICE" if (x_client_source or "").upper() == "DEVICE" else "MANUAL"
    return AuthPrincipal(user=user, role=user.role, source=src, actor_label=user.full_name)
