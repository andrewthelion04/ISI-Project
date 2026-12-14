"""Dispatcher statistics computed from the position history."""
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
