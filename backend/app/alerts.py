"""Alerts: stored in the alerts table and pushed on /ws/alerts (from the dispatcher or from TPBI)."""
import logging

from sqlalchemy import select

from . import realtime
from .db import Session
from .models import Alert

log = logging.getLogger("alerts")

# TPBI alert ids already handled since startup: the collector republishes every alert at each poll.
_seen_tpbi: set[str] = set()


def payload(alert: Alert) -> dict:
    """Message format on /ws/alerts (and the POST /alerts response)."""
    return {"id": alert.id, "route_id": alert.route_id, "message": alert.message, "source": alert.source,
            "created_at": alert.created_at.isoformat()}


def broadcast(alert: Alert) -> None:
    realtime.broadcast("alerts", payload(alert))


def store_tpbi(msg: dict) -> int:
    """Stores a TPBI alert (one row per tracked line) the first time it is seen; returns new rows.

    Already stored = same source, line and message (also survives a backend restart).
    """
    if msg["alert_id"] in _seen_tpbi:
        return 0
    message = msg["header"].strip()
    if msg.get("description"):
        message = f"{message}\n{msg['description'].strip()}"
    new = []
    try:
        for route_id in msg["route_ids"]:
            exists = Session.scalar(select(Alert.id).where(
                Alert.source == "tpbi", Alert.route_id == route_id, Alert.message == message))
            if exists is None:
                alert = Alert(route_id=route_id, message=message, source="tpbi")
                Session.add(alert)
                new.append(alert)
        Session.commit()
        for alert in new:
            broadcast(alert)
        _seen_tpbi.add(msg["alert_id"])
    except Exception:
        Session.rollback()
        log.exception("failed to store TPBI alert %s", msg.get("alert_id"))
    finally:
        Session.remove()
    return len(new)
