"""Dispatcher statistics computed from the position history."""
import json

from sqlalchemy import text

from .db import Session

# Consecutive positions of the same vehicle on the same trip. A pair counts only if the gap is
# between MIN_GAP_S and MAX_GAP_S (no long holes, no duplicates) and the speed is below MAX_KMH
# (GPS jumps). Distance: Haversine on WGS84 (R = 6371008.8 m, as in geo.py).
# The hourly average is total distance / total time, i.e. the commercial speed, stops included.
MIN_GAP_S, MAX_GAP_S, MAX_KMH = 10, 300, 80

_ROUTE_SPEEDS_SQL = text("""
WITH pairs AS (
    SELECT route_id, recorded_at, lat, lon,
           LAG(lat) OVER w AS prev_lat, LAG(lon) OVER w AS prev_lon,
           EXTRACT(EPOCH FROM recorded_at - LAG(recorded_at) OVER w) AS dt
    FROM vehicle_positions
    WHERE recorded_at >= now() - make_interval(days => :days) AND trip_id IS NOT NULL
    WINDOW w AS (PARTITION BY vehicle_id, trip_id ORDER BY recorded_at)
), legs AS (
    SELECT route_id,
           EXTRACT(HOUR FROM recorded_at AT TIME ZONE 'Europe/Bucharest')::int AS hour,
           dt,
           2 * 6371008.8 * ASIN(SQRT(
               POWER(SIN(RADIANS(lat - prev_lat) / 2), 2) +
               COS(RADIANS(prev_lat)) * COS(RADIANS(lat)) * POWER(SIN(RADIANS(lon - prev_lon) / 2), 2)
           )) AS dist_m
    FROM pairs
    WHERE dt BETWEEN :min_gap AND :max_gap
)
SELECT l.route_id, r.short_name, l.hour,
       SUM(l.dist_m) / SUM(l.dt) * 3.6 AS avg_speed_kmh,
       COUNT(*) AS samples
FROM legs l JOIN routes r USING (route_id)
WHERE l.dist_m / l.dt * 3.6 < :max_kmh
GROUP BY l.route_id, r.short_name, l.hour
ORDER BY l.route_id, l.hour
""")


def route_speeds(days: int = 7) -> dict:
    """Average speed per line and local hour (Europe/Bucharest) over the last `days` days."""
    rows = Session.execute(_ROUTE_SPEEDS_SQL, {"days": days, "min_gap": MIN_GAP_S, "max_gap": MAX_GAP_S,
                                               "max_kmh": MAX_KMH}).all()
    routes: dict[str, dict] = {}
    for route_id, short_name, hour, speed, samples in rows:
        r = routes.setdefault(route_id, {"route_id": route_id, "short_name": short_name, "hours": []})
        r["hours"].append({"hour": hour, "avg_speed_kmh": round(float(speed), 1), "samples": samples})
    return {"days": days, "routes": list(routes.values())}


# Segments with fewer samples than this are left out of the top (one slow trip is not a pattern).
TOP_MIN_SAMPLES = 3


def _segment_rows(hour: int | None):
    """segment_speeds joined with segments, routes and stop names (reads only the aggregate)."""
    sql = text("""
        SELECT g.id, g.route_id, r.short_name, r.route_type, g.direction_id, g.sequence,
               g.from_stop_id, fs.name, g.to_stop_id, ts.name, g.length_m, g.geometry,
               SUM(s.avg_speed_kmh * s.samples) / SUM(s.samples) AS avg_speed_kmh, SUM(s.samples) AS samples
        FROM segment_speeds s
        JOIN segments g ON g.id = s.segment_id
        JOIN routes r ON r.route_id = g.route_id
        JOIN stops fs ON fs.stop_id = g.from_stop_id
        JOIN stops ts ON ts.stop_id = g.to_stop_id
        WHERE (CAST(:hour AS int) IS NULL OR s.hour = :hour)
        GROUP BY g.id, r.short_name, r.route_type, fs.name, ts.name
    """)
    return Session.execute(sql, {"hour": hour}).all()


def _segment_dict(row, with_geometry: bool) -> dict:
    (seg_id, route_id, short_name, route_type, direction_id, sequence,
     from_id, from_name, to_id, to_name, length_m, geometry, speed, samples) = row
    d = {
        "segment_id": seg_id, "route_id": route_id, "short_name": short_name, "route_type": route_type,
        "direction_id": direction_id, "sequence": sequence,
        "from_stop": {"stop_id": from_id, "name": from_name}, "to_stop": {"stop_id": to_id, "name": to_name},
        "length_m": length_m, "avg_speed_kmh": round(float(speed), 1), "samples": int(samples),
    }
    if with_geometry:
        d["geometry"] = json.loads(geometry)
    return d


def segment_speeds(hour: int) -> dict:
    """Speed map for one local hour: every segment with data, with its GeoJSON geometry (WGS84)."""
    rows = sorted(_segment_rows(hour), key=lambda r: (r[1], r[4], r[5]))
    return {"hour": hour, "segments": [_segment_dict(r, with_geometry=True) for r in rows]}


def top_segments(hour: int | None, limit: int) -> dict:
    """Slowest segments (all hours, or one local hour), with at least TOP_MIN_SAMPLES samples."""
    rows = [r for r in _segment_rows(hour) if r[13] >= TOP_MIN_SAMPLES]
    rows.sort(key=lambda r: r[12])
    return {"hour": hour, "min_samples": TOP_MIN_SAMPLES, "segments": [_segment_dict(r, with_geometry=False) for r in rows[:limit]]}


# On time = at most 1 min early and at most 3 min late, against the static timetable.
ON_TIME_EARLY_S, ON_TIME_LATE_S = -60, 180

_PUNCTUALITY_SQL = """
    SELECT {group},
           AVG(d.delay_s) AS avg_delay_s,
           100.0 * AVG(CASE WHEN d.delay_s BETWEEN :early AND :late THEN 1 ELSE 0 END) AS on_time_pct,
           COUNT(*) AS samples
    FROM arrival_delays d JOIN routes r USING (route_id)
    WHERE d.observed_at >= now() - make_interval(days => :days) {where}
    GROUP BY {group}
    ORDER BY {group}
"""


def _punctuality_values(avg_delay, on_time, samples) -> dict:
    return {"avg_delay_s": round(float(avg_delay)), "on_time_pct": round(float(on_time), 1), "samples": samples}


def route_punctuality(route_id: str, days: int) -> dict:
    """Average delay and share of on-time arrivals per local hour, for one line."""
    group = "EXTRACT(HOUR FROM d.observed_at AT TIME ZONE 'Europe/Bucharest')::int"
    sql = text(_PUNCTUALITY_SQL.format(group=group, where="AND d.route_id = :route_id"))
    rows = Session.execute(sql, {"days": days, "route_id": route_id, "early": ON_TIME_EARLY_S,
                                 "late": ON_TIME_LATE_S}).all()
    return {"route_id": route_id, "days": days, "on_time_window_s": [ON_TIME_EARLY_S, ON_TIME_LATE_S],
            "hours": [{"hour": h, **_punctuality_values(*rest)} for h, *rest in rows]}


def network_punctuality(days: int) -> dict:
    """Average delay and share of on-time arrivals per line, over the last `days` days."""
    sql = text(_PUNCTUALITY_SQL.format(group="d.route_id, r.short_name", where=""))
    rows = Session.execute(sql, {"days": days, "early": ON_TIME_EARLY_S, "late": ON_TIME_LATE_S}).all()
    return {"days": days, "on_time_window_s": [ON_TIME_EARLY_S, ON_TIME_LATE_S],
            "routes": [{"route_id": rid, "short_name": name, **_punctuality_values(*rest)} for rid, name, *rest in rows]}
