from __future__ import annotations

from typing import Any

import firebase_admin
from firebase_admin import auth as fb_auth
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import User


def _ensure_firebase_app() -> None:
    if firebase_admin._apps:
        return
    settings = get_settings()
    options = {"projectId": settings.firebase_project_id} if settings.firebase_project_id else None
    firebase_admin.initialize_app(options=options)


def verify_firebase_token(id_token: str) -> dict[str, Any]:
    _ensure_firebase_app()
    decoded = fb_auth.verify_id_token(id_token)
    if not decoded.get("email_verified", False):
        raise ValueError("Firebase email must be verified")
    return decoded


def upsert_firebase_user(decoded: dict[str, Any], db: Session) -> User:
    uid = str(decoded["uid"])
    email = str(decoded.get("email", "")).lower()
    name = str(decoded.get("name") or email.split("@")[0] or "Firebase User")
    role = str(decoded.get("role") or "VIEWER").upper()
    if role not in {"ADMIN", "OPERATOR", "VIEWER"}:
        role = "VIEWER"

    user = db.scalar(select(User).where(User.firebase_uid == uid))
    if user is None and email:
        user = db.scalar(select(User).where(User.email == email))

    if user is None:
        user = User(firebase_uid=uid, email=email, full_name=name, role=role)
        db.add(user)
    else:
        user.firebase_uid = uid
        user.role = role
        if name:
            user.full_name = name

    db.commit()
    db.refresh(user)
    return user
