"""Segment speeds from the position history (batch job).

For every trip, each position is projected on the chain of segments of its route and direction
(linear referencing: distance along the line from the first stop). The time the trip passes each
stop is interpolated between two consecutive positions. Segment speed = length_m / time between
the passages at its start and end stop (same trip_id). Hourly averages (total length / total time,
local hour of the passage at the start stop) are rewritten in segment_speeds; the same pass fills
vehicle_positions.segment_id.

Distances are Haversine on WGS84. A local flat approximation is used only to find the closest
point of an edge (never for distances or speeds); Web Mercator is never used here.
"""
import bisect
import json
import logging
import threading
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from math import cos, radians
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select, update

from .db import Session
from .geo import haversine_m
from .models import Segment, SegmentSpeed, VehiclePosition

log = logging.getLogger("speeds")
LOCAL_TZ = ZoneInfo("Europe/Bucharest")

MAX_OFFSET_M = 60        # a position farther than this from the line is ignored (GPS error, depot)
MAX_AHEAD_M = 3000       # search window ahead of the previous match (a vehicle moves < 3 km between reports)
BACKTRACK_M = 30         # small backward moves are GPS jitter: kept at the previous measure
MAX_GAP_S = 300          # no interpolation across holes longer than this
MAX_KMH = 80             # segment speeds above this are measurement errors
DAYS = 7                 # recompute window
EVERY_S = 1800           # periodic recompute in the backend


class Chain:
    """Segments of one (route, direction) joined in order, as a polyline with cumulative measures."""

    def __init__(self, segments: list[Segment]):
        self.segments = segments
        self.pts: list[tuple[float, float]] = []   # (lon, lat)
        self.cum: list[float] = []                 # measure (m) at each point
        self.stop_m: list[float] = []              # measure at each stop: start of each segment + end of the last
        self.edge_seg: list[int] = []              # segment index of each edge
        m = 0.0
        for i, seg in enumerate(segments):
            coords = [tuple(c) for c in json.loads(seg.geometry)["coordinates"]]
            if not self.pts:
                self.pts.append(coords[0])
                self.cum.append(0.0)
            elif self.pts[-1] != coords[0]:
                # Gap between segments (a segment skipped by the ETL): bridge it, as part of the previous one.
                m += haversine_m(self.pts[-1][1], self.pts[-1][0], coords[0][1], coords[0][0])
                self.pts.append(coords[0])
                self.cum.append(m)
                self.edge_seg.append(i - 1)
            self.stop_m.append(m)  # start stop of segment i
            for c in coords[1:]:
                m += haversine_m(self.pts[-1][1], self.pts[-1][0], c[1], c[0])
                self.pts.append(c)
                self.cum.append(m)
                self.edge_seg.append(i)
        self.stop_m.append(m)  # end stop of the last segment

    def project(self, lon: float, lat: float, start: int, end: int) -> tuple[float, float, int] | None:
        """Closest point on edges [start, end): (measure, offset_m, edge)."""
        best = None
        k = cos(radians(lat))
        for e in range(max(0, start), min(end, len(self.pts) - 1)):
            (x1, y1), (x2, y2) = self.pts[e], self.pts[e + 1]
            dx, dy = (x2 - x1) * k, y2 - y1
            norm = dx * dx + dy * dy
            t = 0.0 if norm == 0 else max(0.0, min(1.0, ((lon - x1) * k * dx + (lat - y1) * dy) / norm))
            px, py = x1 + t * (x2 - x1), y1 + t * (y2 - y1)
            approx = ((lon - px) * k) ** 2 + (lat - py) ** 2
            if best is None or approx < best[0]:
                best = (approx, e, t, px, py)
        if best is None:
            return None
        _, e, t, px, py = best
        measure = self.cum[e] + t * (self.cum[e + 1] - self.cum[e])
        return measure, haversine_m(lat, lon, py, px), e


def _load_chains() -> dict[tuple[str, int], Chain]:
    by_dir: dict[tuple[str, int], list[Segment]] = defaultdict(list)
    for seg in Session.scalars(select(Segment).order_by(Segment.route_id, Segment.direction_id, Segment.sequence)):
        by_dir[(seg.route_id, seg.direction_id)].append(seg)
    return {key: Chain(segs) for key, segs in by_dir.items()}


def _trip_series(chain: Chain, positions: list) -> list[tuple[float, float, int, int]]:
    """[(t, measure, segment index, position id)] for one trip, non-decreasing measures."""
    series = []
    edge = None
    for pos_id, lat, lon, ts in positions:
        if edge is None:
            hit = chain.project(lon, lat, 0, len(chain.pts))
        else:
            end = bisect.bisect_right(chain.cum, chain.cum[edge] + MAX_AHEAD_M) + 1
            hit = chain.project(lon, lat, edge - 2, end)
        if hit is None or hit[1] > MAX_OFFSET_M:
            continue
        measure, _, e = hit
        if series and measure < series[-1][1]:
            if series[-1][1] - measure > BACKTRACK_M:
                continue  # jumped backwards: wrong match or a new loop; ignore this position
            measure = series[-1][1]
        edge = e
        series.append((ts.timestamp(), measure, chain.edge_seg[min(e, len(chain.edge_seg) - 1)], pos_id))
    return series


def _passages(chain: Chain, series: list) -> dict[int, float]:
    """Stop index -> interpolated passage time (POSIX s)."""
    out = {}
    for (t1, m1, *_), (t2, m2, *_) in zip(series, series[1:]):
        if t2 - t1 > MAX_GAP_S or m2 <= m1:
            continue
        lo = bisect.bisect_left(chain.stop_m, m1)
        hi = bisect.bisect_right(chain.stop_m, m2)
        for k in range(lo, hi):
            out.setdefault(k, t1 + (chain.stop_m[k] - m1) / (m2 - m1) * (t2 - t1))
    return out


def compute(days: int = DAYS) -> dict:
    """Recompute segment_speeds from the last `days` days and fill vehicle_positions.segment_id."""
    started = time.monotonic()
    chains = _load_chains()
    since = datetime.now(timezone.utc) - timedelta(days=days)
    rows = Session.execute(
        select(VehiclePosition.id, VehiclePosition.trip_id, VehiclePosition.route_id, VehiclePosition.direction_id,
               VehiclePosition.lat, VehiclePosition.lon, VehiclePosition.recorded_at, VehiclePosition.segment_id)
        .where(VehiclePosition.recorded_at >= since, VehiclePosition.trip_id.is_not(None),
               VehiclePosition.direction_id.is_not(None))
        .order_by(VehiclePosition.trip_id, VehiclePosition.recorded_at)
    ).all()

    trips: dict[tuple, list] = defaultdict(list)
    current_segment = {}
    for pos_id, trip_id, route_id, direction_id, lat, lon, ts, seg_id in rows:
        trips[(trip_id, route_id, direction_id, ts.astimezone(LOCAL_TZ).date())].append((pos_id, lat, lon, ts))
        current_segment[pos_id] = seg_id

    sums: dict[tuple[int, int], list[float]] = defaultdict(lambda: [0.0, 0.0, 0])  # (segment, hour) -> m, s, n
    assign: dict[int, int] = {}
    for (trip_id, route_id, direction_id, _), positions in trips.items():
        chain = chains.get((route_id, direction_id))
        if chain is None:
            continue
        series = _trip_series(chain, positions)
        for _, _, seg_idx, pos_id in series:
            assign[pos_id] = chain.segments[seg_idx].id
        passages = _passages(chain, series)
        for k, seg in enumerate(chain.segments):
            if k in passages and k + 1 in passages:
                dt = passages[k + 1] - passages[k]
                if dt <= 0 or seg.length_m / dt * 3.6 > MAX_KMH:
                    continue
                hour = datetime.fromtimestamp(passages[k], LOCAL_TZ).hour
                s = sums[(seg.id, hour)]
                s[0] += seg.length_m
                s[1] += dt
                s[2] += 1

    Session.execute(delete(SegmentSpeed))
    Session.add_all(SegmentSpeed(segment_id=seg_id, hour=hour, avg_speed_kmh=round(m / s * 3.6, 2), samples=n)
                    for (seg_id, hour), (m, s, n) in sums.items())
    changed = [{"id": pid, "segment_id": sid} for pid, sid in assign.items() if current_segment.get(pid) != sid]
    if changed:
        Session.execute(update(VehiclePosition), changed)
    Session.commit()
    result = {"positions": len(rows), "trips": len(trips), "positions_on_segments": len(assign),
              "segment_hours": len(sums), "samples": sum(v[2] for v in sums.values()),
              "seconds": round(time.monotonic() - started, 1)}
    log.info("segment speeds recomputed: %s", result)
    return result


def start_periodic() -> None:
    def loop():
        while True:
            try:
                compute()
            except Exception:
                Session.rollback()
                log.exception("segment speeds recompute failed")
            finally:
                Session.remove()
            time.sleep(EVERY_S)

    threading.Thread(target=loop, name="segment-speeds", daemon=True).start()
