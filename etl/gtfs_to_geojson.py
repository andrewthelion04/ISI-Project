"""ETL: extract the tracked lines from TPBI GTFS static and write GeoJSON for the map / ArcGIS Online.

Usage:
    python etl/gtfs_to_geojson.py <gtfs.zip | unzipped_gtfs_dir> [--publish]

The tracked lines come from the TRACKED_ROUTES environment variable (same source and format
as the collector: comma-separated GTFS route_id values, e.g. "68,247,75,184,146").

Output (etl/output/):
    routes.geojson  - one LineString per (route_id, direction_id): the most frequent shape
                      among that route's trips in that direction
    stops.geojson   - one Point per stop served by the trips that use those shapes

--publish also copies both files to frontend/public/data/, where Angular serves them at /data/.

GTFS files are large: everything is streamed row by row with the csv module
(the zip archive is read directly, without extracting it to disk).
TODO: also emit segments (stop -> stop, per direction, with length_m via Haversine) for the DB.
"""
import csv
import io
import json
import os
import shutil
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

ETL_DIR = Path(__file__).resolve().parent
OUT_DIR = ETL_DIR / "output"
PUBLISH_DIR = ETL_DIR.parent / "frontend" / "public" / "data"
OUTPUT_FILES = ("routes.geojson", "stops.geojson")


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
    for t in gtfs.rows("trips.txt"):
        if t["route_id"] not in routes or not t.get("shape_id"):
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
    for st in gtfs.rows("stop_times.txt"):
        route_id = trip_route.get(st["trip_id"])
        if route_id:
            stop_routes[st["stop_id"]].add(route_id)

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
    for s in gtfs.rows("stops.txt"):
        served_by = stop_routes.get(s["stop_id"])
        if not served_by:
            continue
        names = sorted({routes[rid]["route_short_name"] for rid in served_by}, key=line_sort_key)
        stop_features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [float(s["stop_lon"]), float(s["stop_lat"])]},
            "properties": {"stop_id": s["stop_id"], "name": s["stop_name"], "routes": ", ".join(names)},
        })
    stop_features.sort(key=lambda f: f["properties"]["stop_id"])

    OUT_DIR.mkdir(exist_ok=True)
    for name, feats in zip(OUTPUT_FILES, (route_features, stop_features)):
        text = json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False)
        (OUT_DIR / name).write_text(text, encoding="utf-8")

    lines = ", ".join(f"{routes[rid]['route_short_name']} ({rid})" for rid in sorted(routes, key=lambda x: line_sort_key(routes[x]["route_short_name"])))
    print(f"lines:  {len(routes)}  [{lines}]")
    print(f"shapes: {len(route_features)}  -> {OUT_DIR / 'routes.geojson'}")
    print(f"stops:  {len(stop_features)}  -> {OUT_DIR / 'stops.geojson'}")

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
