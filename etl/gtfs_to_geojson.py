"""ETL: extract the tracked lines from TPBI GTFS static and write GeoJSON for the map / ArcGIS Online.

Usage:
    python etl/gtfs_to_geojson.py <gtfs.zip | unzipped_gtfs_dir> [--publish]

The tracked lines come from the TRACKED_ROUTES environment variable (same source and format
as the collector: comma-separated GTFS route_id values, e.g. "68,247,75,184,146").

Output (etl/output/):
    routes.geojson  - one LineString per (route_id, direction_id): the most frequent shape
                      among that route's trips in that direction
    stops.geojson   - one Point per stop served by the trips that use those shapes
    segments.geojson - one LineString per pair of consecutive stops (per route and direction), cut
                      from the chosen shape, with length_m (Haversine); loaded into the DB by the
                      backend (`flask load-static`)
    trips.csv       - trip_id, route_id, direction_id for every trip of the tracked routes; the
                      collector fills direction_id from it (missing in the realtime feed)
    stop_times.csv  - trip_id, stop_sequence, stop_id, arrival_time (scheduled, GTFS HH:MM:SS) for
                      every trip of the tracked routes; the backend uses it ONLY for punctuality
                      (delay = predicted - scheduled), never as a fallback for arrivals

--publish also copies routes.geojson, stops.geojson and segments.geojson to frontend/public/data/,
where Angular serves them at /data/ (segments give the frontend the stop order of each direction).

GTFS files are large: everything is streamed row by row with the csv module
(the zip archive is read directly, without extracting it to disk).
"""
import csv
import io
import json
import os
import shutil
import sys
import zipfile
from collections import Counter, defaultdict
from math import asin, cos, radians, sin, sqrt
from pathlib import Path

ETL_DIR = Path(__file__).resolve().parent
OUT_DIR = ETL_DIR / "output"
PUBLISH_DIR = ETL_DIR.parent / "frontend" / "public" / "data"
OUTPUT_FILES = ("routes.geojson", "stops.geojson", "segments.geojson")  # published to the frontend
EARTH_RADIUS_M = 6_371_008.8
# A stop is matched on the shape at most this far (along the shape) after the previous stop, so a
# line that passes the same place twice (e.g. the tram 1 ring) is not matched on the later pass.
MAX_STOP_GAP_M = 3000
# Segments whose end stop is farther than this from the shape are skipped (the shape does not cover
# them, e.g. a terminal loop that the shape leaves out).
MAX_STOP_OFFSET_M = 100


# Intentional copy of tracked_routes() from collector/common.py, so the ETL does not depend on
# paho-mqtt. Keep both in the same format (TRACKED_ROUTES = comma-separated GTFS route_id values).
def tracked_routes() -> set[str]:
    """Same format as collector/common.py:tracked_routes(). Not imported, to keep the ETL independent."""
    raw = os.environ.get("TRACKED_ROUTES", "")
    return {r.strip() for r in raw.split(",") if r.strip()}


class Gtfs:
    """Row-by-row access to GTFS files, from a .zip archive or an extracted folder."""

    def __init__(self, source: Path):
        self.zip = zipfile.ZipFile(source) if source.is_file() else None
        self.dir = source

    def rows(self, name: str):
        if self.zip:
            with self.zip.open(name) as raw:
                yield from csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig", newline=""))
        else:
            with open(self.dir / name, newline="", encoding="utf-8-sig") as f:
                yield from csv.DictReader(f)


def line_sort_key(short_name: str):
    """Numeric order for line numbers ("69" before "104"), text order otherwise."""
    return (0, int(short_name), "") if short_name.isdigit() else (1, 0, short_name)


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """Geodesic distance on WGS84 coordinates (same formula as backend/app/geo.py)."""
    dlat = radians(lat2 - lat1)
    dlon = radians(lon2 - lon1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_M * asin(sqrt(a))


def project(pts: list[tuple[float, float]], i: int, lon: float, lat: float) -> tuple[float, float, float]:
    """Closest point to (lon, lat) on the shape edge pts[i] -> pts[i+1]: (t in [0, 1], lon, lat).

    Uses a local flat approximation only to find the closest point; distances stay Haversine.
    """
    (x1, y1), (x2, y2) = pts[i], pts[i + 1]
    k = cos(radians(lat))
    dx, dy = (x2 - x1) * k, y2 - y1
    norm = dx * dx + dy * dy
    t = 0.0 if norm == 0 else max(0.0, min(1.0, ((lon - x1) * k * dx + (lat - y1) * dy) / norm))
    return t, x1 + t * (x2 - x1), y1 + t * (y2 - y1)


def cut_segments(pts: list[tuple[float, float]], stops: list[tuple[str, float, float]]):
    """Cuts a shape into stop-to-stop LineStrings.

    pts: shape points (lon, lat) in order; stops: (stop_id, lon, lat) in travel order.
    Each stop is matched on the closest shape edge at or after the previous stop's edge, looking at
    most MAX_STOP_GAP_M ahead. Returns [(from_stop, to_stop, coords, length_m)] and the ids of the
    stops farther than MAX_STOP_OFFSET_M from the shape; segments touching those stops are skipped.
    """
    cum = [0.0]
    for a, b in zip(pts, pts[1:]):
        cum.append(cum[-1] + haversine_m(*a, *b))

    matches = []  # (edge index, t, lon, lat)
    edge, off_shape = 0, set()
    for _, lon, lat in stops:
        best = None
        j = edge
        while j < len(pts) - 1 and (j == edge or cum[j] - cum[edge] <= MAX_STOP_GAP_M):
            t, plon, plat = project(pts, j, lon, lat)
            d = haversine_m(lon, lat, plon, plat)
            if best is None or d < best[0]:
                best = (d, j, t, plon, plat)
            j += 1
        d, edge, t, plon, plat = best
        if d > MAX_STOP_OFFSET_M:
            off_shape.add(len(matches))
        matches.append((edge, t, plon, plat))

    segments = []
    for k in range(len(stops) - 1):
        if k in off_shape or k + 1 in off_shape:
            continue
        (e1, _, lon1, lat1), (e2, _, lon2, lat2) = matches[k], matches[k + 1]
        coords = [[lon1, lat1]] + [list(p) for p in pts[e1 + 1:e2 + 1]] + [[lon2, lat2]]
        length = sum(haversine_m(*a, *b) for a, b in zip(coords, coords[1:]))
        segments.append((stops[k][0], stops[k + 1][0], coords, length))
    return segments, [stops[k][0] for k in sorted(off_shape)]


def main(source: Path, publish: bool) -> None:
    route_ids = tracked_routes()
    if not route_ids:
        sys.exit("TRACKED_ROUTES is empty. Set it to GTFS route_id values, e.g. TRACKED_ROUTES=68,247,75,184,146")

    gtfs = Gtfs(source)
    routes = {r["route_id"]: r for r in gtfs.rows("routes.txt") if r["route_id"] in route_ids}
    missing = route_ids - routes.keys()
    if missing:
        print(f"WARNING: route_id not found in routes.txt: {', '.join(sorted(missing))}")
    if not routes:
        sys.exit("None of the tracked routes exist in this GTFS feed.")

    # Count trips per shape for each (route, direction); remember headsigns per shape.
    shape_counts: dict[tuple[str, int], Counter] = defaultdict(Counter)
    headsigns: dict[str, Counter] = defaultdict(Counter)
    trip_shape: dict[str, str] = {}
    trip_rows: list[tuple[str, str, int]] = []  # (trip_id, route_id, direction_id) -> trips.csv
    for t in gtfs.rows("trips.txt"):
        if t["route_id"] not in routes:
            continue
        trip_rows.append((t["trip_id"], t["route_id"], int(t.get("direction_id") or 0)))
        if not t.get("shape_id"):
            continue
        key = (t["route_id"], int(t.get("direction_id") or 0))
        shape_counts[key][t["shape_id"]] += 1
        trip_shape[t["trip_id"]] = t["shape_id"]
        if t.get("trip_headsign"):
            headsigns[t["shape_id"]][t["trip_headsign"]] += 1

    chosen = {key: counter.most_common(1)[0][0] for key, counter in shape_counts.items()}
    shape_route = {shape_id: route_id for (route_id, _), shape_id in chosen.items()}

    shape_pts: dict[str, list[tuple[int, float, float]]] = {s: [] for s in shape_route}
    for p in gtfs.rows("shapes.txt"):
        if p["shape_id"] in shape_pts:
            shape_pts[p["shape_id"]].append(
                (int(p["shape_pt_sequence"]), float(p["shape_pt_lon"]), float(p["shape_pt_lat"]))
            )

    # Stops served by the trips that run on the chosen shapes (so stops match the drawn lines).
    trip_route = {trip_id: shape_route[s] for trip_id, s in trip_shape.items() if s in shape_route}
    stop_routes: dict[str, set[str]] = defaultdict(set)
    trip_stops: dict[str, list[tuple[int, str]]] = defaultdict(list)
    tracked_trips = {t[0] for t in trip_rows}
    schedule_rows: list[tuple[str, int, str, str]] = []  # -> stop_times.csv
    for st in gtfs.rows("stop_times.txt"):
        if st["trip_id"] in tracked_trips:
            schedule_rows.append((st["trip_id"], int(st["stop_sequence"]), st["stop_id"], st["arrival_time"]))
        route_id = trip_route.get(st["trip_id"])
        if route_id:
            stop_routes[st["stop_id"]].add(route_id)
            trip_stops[st["trip_id"]].append((int(st["stop_sequence"]), st["stop_id"]))

    # Segments follow the most frequent stop sequence among the trips on each chosen shape.
    shape_sequences: dict[str, Counter] = defaultdict(Counter)
    for trip_id, seq in trip_stops.items():
        shape_sequences[trip_shape[trip_id]][tuple(stop_id for _, stop_id in sorted(seq))] += 1

    route_features = []
    for (route_id, direction_id), shape_id in sorted(chosen.items()):
        r = routes[route_id]
        headsign = headsigns[shape_id].most_common(1)[0][0] if headsigns[shape_id] else None
        route_features.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": [[lon, lat] for _, lon, lat in sorted(shape_pts[shape_id])]},
            "properties": {
                "route_id": route_id,
                "short_name": r.get("route_short_name"),
                "route_type": int(r["route_type"]),
                "direction_id": direction_id,
                "shape_id": shape_id,
                "headsign": headsign,
            },
        })

    stop_features = []
    stop_coords: dict[str, tuple[float, float]] = {}
    for s in gtfs.rows("stops.txt"):
        served_by = stop_routes.get(s["stop_id"])
        if not served_by:
            continue
        stop_coords[s["stop_id"]] = (float(s["stop_lon"]), float(s["stop_lat"]))
        names = sorted({routes[rid]["route_short_name"] for rid in served_by}, key=line_sort_key)
        stop_features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [float(s["stop_lon"]), float(s["stop_lat"])]},
            "properties": {"stop_id": s["stop_id"], "name": s["stop_name"], "routes": ", ".join(names)},
        })
    stop_features.sort(key=lambda f: f["properties"]["stop_id"])

    segment_features = []
    for (route_id, direction_id), shape_id in sorted(chosen.items()):
        sequence = shape_sequences[shape_id].most_common(1)[0][0]
        pts = [(lon, lat) for _, lon, lat in sorted(shape_pts[shape_id])]
        cuts, off_shape = cut_segments(pts, [(sid, *stop_coords[sid]) for sid in sequence])
        total = sum(c[3] for c in cuts)
        print(f"segments {routes[route_id]['route_short_name']:>4} dir {direction_id}: {len(cuts)} segments, "
              f"{total / 1000:.1f} km" + (f", SKIPPED stops off the shape: {off_shape}" if off_shape else ""))
        for i, (from_stop, to_stop, coords, length) in enumerate(cuts):
            segment_features.append({
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": coords},
                "properties": {
                    "route_id": route_id,
                    "direction_id": direction_id,
                    "sequence": i,
                    "from_stop_id": from_stop,
                    "to_stop_id": to_stop,
                    "length_m": round(length, 1),
                },
            })

    OUT_DIR.mkdir(exist_ok=True)
    collections = (("routes.geojson", route_features), ("stops.geojson", stop_features),
                   ("segments.geojson", segment_features))
    for name, feats in collections:
        text = json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False)
        (OUT_DIR / name).write_text(text, encoding="utf-8")
    with open(OUT_DIR / "trips.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(("trip_id", "route_id", "direction_id"))
        writer.writerows(sorted(trip_rows))
    with open(OUT_DIR / "stop_times.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(("trip_id", "stop_sequence", "stop_id", "arrival_time"))
        writer.writerows(sorted(schedule_rows))

    lines = ", ".join(f"{routes[rid]['route_short_name']} ({rid})" for rid in sorted(routes, key=lambda x: line_sort_key(routes[x]["route_short_name"])))
    print(f"lines:    {len(routes)}  [{lines}]")
    print(f"shapes:   {len(route_features)}  -> {OUT_DIR / 'routes.geojson'}")
    print(f"stops:    {len(stop_features)}  -> {OUT_DIR / 'stops.geojson'}")
    print(f"segments: {len(segment_features)}  -> {OUT_DIR / 'segments.geojson'}")
    print(f"trips:    {len(trip_rows)}  -> {OUT_DIR / 'trips.csv'}")
    print(f"schedule: {len(schedule_rows)}  -> {OUT_DIR / 'stop_times.csv'}")

    if publish:
        PUBLISH_DIR.mkdir(parents=True, exist_ok=True)
        for name in OUTPUT_FILES:
            shutil.copyfile(OUT_DIR / name, PUBLISH_DIR / name)
        print(f"published to {PUBLISH_DIR}")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--publish"]
    if len(args) != 1:
        sys.exit(__doc__)
    main(Path(args[0]), publish="--publish" in sys.argv[1:])
