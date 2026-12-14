"""Loads the static GTFS data produced by etl/gtfs_to_geojson.py into routes, stops and segments.

Same files as the map (same shapes, same stop_id), so the DB and the ArcGIS layers always match.
"""
import json
from pathlib import Path

from sqlalchemy import delete, update
from sqlalchemy.dialects.postgresql import insert

from .db import Session
from .models import Route, Segment, SegmentSpeed, Stop, VehiclePosition

ETL_OUTPUT = Path(__file__).resolve().parents[2] / "etl" / "output"


def _features(name: str) -> list[dict]:
    path = ETL_OUTPUT / name
    if not path.exists():
        raise SystemExit(f"{path} not found: run etl/gtfs_to_geojson.py first.")
    return json.loads(path.read_text(encoding="utf-8"))["features"]


def _upsert(model, rows: list[dict], key: str) -> None:
    if not rows:
        return
    stmt = insert(model).values(rows)
    cols = {c: stmt.excluded[c] for c in rows[0] if c != key}
    Session.execute(stmt.on_conflict_do_update(index_elements=[key], set_=cols))


def load() -> dict[str, int]:
    """Upserts routes and stops; replaces segments.

    Replacing segments clears segment_speeds and vehicle_positions.segment_id: both are derived
    from segments and are recomputed in batch from the position history (`flask compute-speeds`).
    """
    routes = {}
    for f in _features("routes.geojson"):  # one feature per (route, direction)
        p = f["properties"]
        routes[p["route_id"]] = {"route_id": p["route_id"], "short_name": p["short_name"], "route_type": p["route_type"]}
    stops = [
        {"stop_id": f["properties"]["stop_id"], "name": f["properties"]["name"],
         "lon": f["geometry"]["coordinates"][0], "lat": f["geometry"]["coordinates"][1]}
        for f in _features("stops.geojson")
    ]
    segments = [
        Segment(**{k: f["properties"][k] for k in
                   ("route_id", "direction_id", "sequence", "from_stop_id", "to_stop_id", "length_m")},
                geometry=json.dumps(f["geometry"]))
        for f in _features("segments.geojson")
    ]

    _upsert(Route, list(routes.values()), "route_id")
    _upsert(Stop, stops, "stop_id")
    Session.execute(delete(SegmentSpeed))
    Session.execute(update(VehiclePosition).values(segment_id=None).where(VehiclePosition.segment_id.is_not(None)))
    Session.execute(delete(Segment))
    Session.add_all(segments)
    Session.commit()
    return {"routes": len(routes), "stops": len(stops), "segments": len(segments)}
