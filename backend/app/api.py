"""REST API, prefix /api/v1. Most handlers are stubs for now (TODO)."""
from flask import Blueprint, abort, g, jsonify, request
from sqlalchemy import select

from . import alerts, arrivals, realtime, stats
from .auth import require_role
from .db import Session
from .models import Alert, Favorite, Route, Stop

api = Blueprint("api", __name__, url_prefix="/api/v1")


# ---------- Visitor (no auth) ----------

@api.get("/routes")
def list_routes():
    routes = Session.scalars(select(Route)).all()
    return jsonify([{"route_id": r.route_id, "short_name": r.short_name, "route_type": r.route_type} for r in routes])


@api.get("/stops/<stop_id>/arrivals")
def stop_arrivals(stop_id):
    if Session.get(Stop, stop_id) is None:
        abort(404, "Stația nu există.")
    return jsonify({"stop_id": stop_id, "arrivals": arrivals.next_arrivals(stop_id)})


# ---------- Traveler (calator) ----------

@api.get("/me")
@require_role("calator")
def me():
    """The signed-in user and their role (calator on first login; dispecer is set with `flask set-role`)."""
    return jsonify({"uid": g.user.uid, "email": g.user.email, "role": g.user.role})


@api.get("/favorites")
@require_role("calator")
def list_favorites():
    favs = Session.scalars(select(Favorite).where(Favorite.uid == g.user.uid)).all()
    return jsonify([{"id": f.id, "route_id": f.route_id, "stop_id": f.stop_id} for f in favs])


@api.post("/favorites")
@require_role("calator")
def add_favorite():
    body = request.get_json(silent=True) or {}
    route_id, stop_id = body.get("route_id"), body.get("stop_id")
    if not route_id and not stop_id:
        abort(400, "Trimite route_id sau stop_id.")
    if route_id and Session.get(Route, str(route_id)) is None:
        abort(404, "Linia nu există.")
    if stop_id and Session.get(Stop, str(stop_id)) is None:
        abort(404, "Stația nu există.")
    fav = Favorite(uid=g.user.uid, route_id=route_id, stop_id=stop_id)
    Session.add(fav)
    Session.commit()
    return jsonify({"id": fav.id}), 201


@api.delete("/favorites/<int:fav_id>")
@require_role("calator")
def delete_favorite(fav_id):
    fav = Session.get(Favorite, fav_id)
    if fav is None or fav.uid != g.user.uid:
        abort(404)
    Session.delete(fav)
    Session.commit()
    return "", 204


@api.get("/routes/<route_id>/punctuality")
@require_role("calator")
def route_punctuality(route_id):
    if Session.get(Route, route_id) is None:
        abort(404, "Linia nu există.")
    return jsonify(stats.route_punctuality(route_id, _days_arg()))


def _days_arg() -> int:
    days = request.args.get("days", default=7, type=int)
    if not 1 <= days <= 90:
        abort(400, "days trebuie să fie între 1 și 90.")
    return days


# ---------- Dispatcher (dispecer) ----------

@api.get("/stats/route-speeds")
@require_role("dispecer")
def route_speeds():
    return jsonify(stats.route_speeds(_days_arg()))


@api.get("/stats/segment-speeds")
@require_role("dispecer")
def segment_speeds():
    # Reads ONLY from segment_speeds (+ segments.geometry), never from raw positions.
    hour = request.args.get("hour", type=int)
    if hour is None or not 0 <= hour <= 23:
        abort(400, "hour trebuie să fie între 0 și 23.")
    return jsonify(stats.segment_speeds(hour))


@api.get("/stats/top-segments")
@require_role("dispecer")
def top_segments():
    hour = request.args.get("hour", type=int)
    limit = request.args.get("limit", default=10, type=int)
    if hour is not None and not 0 <= hour <= 23:
        abort(400, "hour trebuie să fie între 0 și 23.")
    return jsonify(stats.top_segments(hour, max(1, min(limit, 50))))


@api.get("/stats/punctuality")
@require_role("dispecer")
def punctuality():
    return jsonify(stats.network_punctuality(_days_arg()))


@api.post("/alerts")
@require_role("dispecer")
def create_alert():
    body = request.get_json(silent=True) or {}
    message = str(body.get("message") or "").strip()
    route_id = body.get("route_id")
    if not message:
        abort(400, "Mesajul alertei lipsește.")
    if route_id and Session.get(Route, str(route_id)) is None:
        abort(404, "Linia nu există.")
    alert = Alert(route_id=route_id or None, created_by=g.user.uid, message=message, source="dispecer")
    Session.add(alert)
    Session.commit()
    alerts.broadcast(alert)
    return jsonify(alerts.payload(alert)), 201


@api.post("/demo")
@require_role("dispecer")
def toggle_demo():
    body = request.get_json(silent=True) or {}
    realtime.state["demo"] = bool(body.get("enabled", not realtime.state["demo"]))
    return jsonify({"demo": realtime.state["demo"]})
