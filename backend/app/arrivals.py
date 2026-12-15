"""Minutes to the next vehicle at a stop, from the latest Trip Updates kept in memory.

No fallback on the static timetable: a line without a live prediction is marked live = false.
"""
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from . import realtime
from .db import Session
from .models import Route, Segment

# A trip update older than this (vehicle stopped reporting, trip ended) is ignored.
STALE_AFTER = timedelta(minutes=10)
# An arrival slightly in the past still counts as "now" (the vehicle may be at the stop).
GRACE = timedelta(seconds=30)


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def routes_at_stop(stop_id: str) -> list[Route]:
    """Tracked lines that stop here, from the segments (the stop starts or ends one of their segments)."""
    route_ids = select(Segment.route_id).where((Segment.from_stop_id == stop_id) | (Segment.to_stop_id == stop_id))
    return Session.scalars(select(Route).where(Route.route_id.in_(route_ids))).all()


# How many upcoming vehicles per line are listed in next_minutes (the next one, then the ones after it).
NEXT_PER_ROUTE = 3


def next_arrivals(stop_id: str, now: datetime | None = None) -> list[dict]:
    now = now or datetime.now(timezone.utc)
    upcoming: dict[str, list[datetime]] = {}  # route_id -> predicted arrivals at this stop
    for msg in list(realtime.state["trip_updates"].values()):
        if now - _parse(msg["timestamp"]) > STALE_AFTER:
            continue
        for stop in msg["stops"]:
            if stop["stop_id"] != stop_id or not stop["arrival_time"]:
                continue
            t = _parse(stop["arrival_time"])
            if t >= now - GRACE:
                upcoming.setdefault(msg["route_id"], []).append(t)

    arrivals = []
    for r in routes_at_stop(stop_id):
        times = sorted(upcoming.get(r.route_id, []))[:NEXT_PER_ROUTE]
        next_minutes = [max(0, round((t - now).total_seconds() / 60)) for t in times]
        arrivals.append({"route_id": r.route_id, "short_name": r.short_name,
                         "minutes": next_minutes[0] if next_minutes else None,
                         "next_minutes": next_minutes, "live": bool(next_minutes)})
    # Live lines first, soonest first; lines without live data last.
    arrivals.sort(key=lambda a: (a["minutes"] is None, a["minutes"] or 0, a["short_name"]))
    return arrivals


def prune_stale(now: datetime | None = None) -> None:
    """Drops trip updates that stopped arriving, so the in-memory state does not grow forever."""
    now = now or datetime.now(timezone.utc)
    stale = [k for k, m in list(realtime.state["trip_updates"].items()) if now - _parse(m["timestamp"]) > STALE_AFTER]
    for k in stale:
        realtime.state["trip_updates"].pop(k, None)
