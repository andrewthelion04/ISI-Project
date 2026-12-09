"""Firebase token verification + role check. Authorization is always enforced here, on the server."""
import os
from functools import wraps

import firebase_admin
from firebase_admin import auth as fb_auth
from firebase_admin import credentials
from flask import abort, g, request

from .db import Session
from .models import User

# Role hierarchy: dispecer has every right of calator.
ROLE_LEVEL = {"calator": 1, "dispecer": 2}


def init_firebase() -> None:
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(os.environ["FIREBASE_CREDENTIALS"]))


def require_role(role: str):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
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
