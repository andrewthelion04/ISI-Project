"""Arrival delays for punctuality: predicted arrival (Trip Updates) - scheduled arrival (GTFS static).

The TPBI feed has no delay field, so the scheduled time comes from etl/output/stop_times.csv.
The static timetable is used ONLY here, for statistics; arrivals (arrivals.py) stay live-only.
Only stops the vehicle has reached (or is about to reach) are stored: the last estimate before
the stop leaves the feed is close to the real arrival. One row per (trip, stop, service day),
updated in place, so a delay is never counted twice.
"""
import csv
import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from .db import Session
from .models import ArrivalDelay, Stop

log = logging.getLogger("punctuality")
LOCAL_TZ = ZoneInfo("Europe/Bucharest")
STOP_TIMES_CSV = Path(__file__).resolve().parents[2] / "etl" / "output" / "stop_times.csv"
REACHED_WITHIN = timedelta(seconds=60)  # store stops reached or reached within this
MAX_ABS_DELAY_S = 3600                  # larger values mean a wrong service day / trip match

_schedule: dict[tuple[str, int], int] | None = None  # (trip_id, stop_sequence) -> seconds after service-day midnight
_stop_ids: set[str] = set()


def _load() -> None:
    global _schedule, _stop_ids
    _schedule = {}
    if not STOP_TIMES_CSV.exists():
        log.warning("%s not found (run the ETL): punctuality is not recorded", STOP_TIMES_CSV)
    else:
        with open(STOP_TIMES_CSV, newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                h, m, s = map(int, row["arrival_time"].split(":"))  # GTFS: hours may exceed 23
                _schedule[(row["trip_id"], int(row["stop_sequence"]))] = h * 3600 + m * 60 + s
        log.info("static schedule loaded: %d stop times", len(_schedule))
    _stop_ids = set(Session.scalars(select(Stop.stop_id)))


def record(msg: dict, now: datetime | None = None) -> int:
    """Upserts the delays of the reached stops of one stb/delays message. Returns the row count."""
    if _schedule is None:
        _load()
    if not _schedule or not msg.get("start_date"):
        return 0
    now = now or datetime.now(timezone.utc)
    service_day = datetime.strptime(msg["start_date"], "%Y%m%d").replace(tzinfo=LOCAL_TZ)
    rows = []
    for stop in msg["stops"]:
        if not stop["arrival_time"] or stop["stop_sequence"] is None or stop["stop_id"] not in _stop_ids:
            continue
        predicted = datetime.fromisoformat(stop["arrival_time"].replace("Z", "+00:00"))
        scheduled_s = _schedule.get((msg["trip_id"], stop["stop_sequence"]))
        if scheduled_s is None or predicted > now + REACHED_WITHIN:
            continue
        delay = round((predicted - (service_day + timedelta(seconds=scheduled_s))).total_seconds())
        if abs(delay) > MAX_ABS_DELAY_S:
            continue
        rows.append({"trip_id": msg["trip_id"], "route_id": msg["route_id"], "stop_id": stop["stop_id"],
                     "service_date": service_day.date(), "delay_s": delay, "observed_at": predicted})
    # A trip can pass the same stop twice (terminal loop): keep the last passage, one row per key.
    rows = list({(r["trip_id"], r["stop_id"], r["service_date"]): r for r in rows}.values())
    if not rows:
        return 0
    stmt = insert(ArrivalDelay).values(rows)
    stmt = stmt.on_conflict_do_update(
        index_elements=["trip_id", "stop_id", "service_date"],
        set_={"delay_s": stmt.excluded.delay_s, "observed_at": stmt.excluded.observed_at},
    )
    try:
        Session.execute(stmt)
        Session.commit()
    except Exception:
        Session.rollback()
        log.exception("failed to store delays of trip %s", msg.get("trip_id"))
        return 0
    finally:
        Session.remove()
    return len(rows)
