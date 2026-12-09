"""ETL: extract the chosen lines from TPBI GTFS static and write GeoJSON for ArcGIS Online.

Usage:
    python etl/gtfs_to_geojson.py <unzipped_gtfs_dir> <route_id> [<route_id> ...]

Output (etl/output/):
    routes.geojson  - one LineString per (route_id, direction_id), from shapes.txt
    stops.geojson   - one Point per stop served by the chosen routes

GTFS files are large: everything is streamed row by row with the csv module.
TODO: also emit segments (stop -> stop, per direction, with length_m via Haversine) for the DB.
"""
import csv
import json
import sys
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent / "output"


def rows(gtfs_dir: Path, name: str):
    with open(gtfs_dir / name, newline="", encoding="utf-8-sig") as f:
        yield from csv.DictReader(f)


def main(gtfs_dir: Path, route_ids: set[str]) -> None:
    routes = {r["route_id"]: r for r in rows(gtfs_dir, "routes.txt") if r["route_id"] in route_ids}

    # One representative shape per (route, direction). TODO: pick the most frequent shape instead of the first.
    trips_by_id: dict[str, dict] = {}
    shape_for: dict[tuple[str, str], str] = {}
    for t in rows(gtfs_dir, "trips.txt"):
        if t["route_id"] in routes:
            trips_by_id[t["trip_id"]] = t
            shape_for.setdefault((t["route_id"], t.get("direction_id", "0")), t["shape_id"])

    wanted_shapes = set(shape_for.values())
    shape_pts: dict[str, list[tuple[int, float, float]]] = {s: [] for s in wanted_shapes}
    for p in rows(gtfs_dir, "shapes.txt"):
        if p["shape_id"] in shape_pts:
            shape_pts[p["shape_id"]].append(
                (int(p["shape_pt_sequence"]), float(p["shape_pt_lon"]), float(p["shape_pt_lat"]))
            )

    stop_ids = {st["stop_id"] for st in rows(gtfs_dir, "stop_times.txt") if st["trip_id"] in trips_by_id}

    route_features = []
    for (route_id, direction_id), shape_id in shape_for.items():
        pts = sorted(shape_pts[shape_id])
        r = routes[route_id]
        route_features.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": [[lon, lat] for _, lon, lat in pts]},
            "properties": {
                "route_id": route_id,
                "direction_id": int(direction_id or 0),
                "short_name": r.get("route_short_name"),
                "route_type": int(r["route_type"]),
                "color": r.get("route_color"),
            },
        })

    stop_features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [float(s["stop_lon"]), float(s["stop_lat"])]},
            "properties": {"stop_id": s["stop_id"], "name": s["stop_name"]},
        }
        for s in rows(gtfs_dir, "stops.txt")
        if s["stop_id"] in stop_ids
    ]

    OUT_DIR.mkdir(exist_ok=True)
    for name, feats in (("routes.geojson", route_features), ("stops.geojson", stop_features)):
        (OUT_DIR / name).write_text(json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False))
        print(f"{name}: {len(feats)} features")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), set(sys.argv[2:]))
