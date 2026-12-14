"""Firebase token verification + role check. Authorization is always enforced here, on the server."""
import logging
import os
from functools import wraps

import firebase_admin
from firebase_admin import auth as fb_auth
from firebase_admin import credentials
from flask import abort, g, request

from .db import Session
from .models import User

log = logging.getLogger("auth")

# Role hierarchy: dispecer has every right of calator.
ROLE_LEVEL = {"calator": 1, "dispecer": 2}


def init_firebase() -> None:
    """Without FIREBASE_CREDENTIALS the backend still starts: public routes and the live map work,
    protected routes answer 503."""
    if firebase_admin._apps:
        return
    path = os.environ.get("FIREBASE_CREDENTIALS")
    if not path:
        log.warning("FIREBASE_CREDENTIALS is not set: protected routes will answer 503")
        return
    try:
        firebase_admin.initialize_app(credentials.Certificate(path))
    except Exception:
        log.exception("Firebase init failed (FIREBASE_CREDENTIALS=%s): protected routes will answer 503", path)


def require_role(role: str):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            if not firebase_admin._apps:
                abort(503, "Autentificarea nu este configurată pe server.")
            header = request.headers.get("Authorization", "")
            if not header.startswith("Bearer "):
                abort(401)
            try:
                claims = fb_auth.verify_id_token(header.removeprefix("Bearer "))
            except Exception:
                abort(401)
            user = Session.get(User, claims["uid"])
            if user is None:
                # First login: register as calator. Dispecer role is assigned manually in the DB.
                user = User(uid=claims["uid"], email=claims.get("email", ""), role="calator")
                Session.add(user)
                Session.commit()
            if ROLE_LEVEL[user.role] < ROLE_LEVEL[role]:
                abort(403)
            g.user = user
            return fn(*args, **kwargs)

        return wrapper

    return decorator
