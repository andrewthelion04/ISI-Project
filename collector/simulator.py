"""Simulator (demo mode): publishes fake positions along the real route shapes on stb/demo/{route_id}.

Uses the same message format as the collector. Demo positions are never stored in the database.
Each vehicle moves along its shape (etl/output/routes.geojson) at a realistic urban speed;
distances are Haversine on WGS84.
"""
import bisect
import json
import logging
import random
import time
from math import asin, atan2, cos, degrees, radians, sin, sqrt
from pathlib import Path

from common import TOPIC_DEMO, connect_mqtt, position_message, publish_json

log = logging.getLogger("simulator")

ROUTES_GEOJSON = Path(__file__).resolve().parent.parent / "etl" / "output" / "routes.geojson"
TICK_S = 5
VEHICLES_PER_DIRECTION = 3
SPEED_KMH = (15, 22)  # each vehicle gets a random speed in this range
EARTH_RADIUS_M = 6_371_008.8


def haversine_m(lon1, lat1, lon2, lat2) -> float:
    dlat, dlon = radians(lat2 - lat1), radians(lon2 - lon1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_M * asin(sqrt(a))


def bearing_deg(lon1, lat1, lon2, lat2) -> float:
    """Initial bearing from point 1 to point 2, degrees clockwise from north."""
    p1, p2, dl = radians(lat1), radians(lat2), radians(lon2 - lon1)
    return (degrees(atan2(sin(dl) * cos(p2), cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl))) + 360) % 360


class Shape:
    def __init__(self, route_id: str, direction_id: int, coords: list[list[float]]):
        self.route_id, self.direction_id, self.coords = route_id, direction_id, coords
        self.cum = [0.0]
        for a, b in zip(coords, coords[1:]):
            self.cum.append(self.cum[-1] + haversine_m(*a, *b))
        self.length = self.cum[-1]

    def at(self, distance: float) -> tuple[float, float, float]:
        """(lon, lat, bearing) at `distance` metres from the start (wraps around at the end)."""
        d = distance % self.length
        i = min(max(bisect.bisect_right(self.cum, d) - 1, 0), len(self.coords) - 2)
        (lon1, lat1), (lon2, lat2) = self.coords[i], self.coords[i + 1]
        span = self.cum[i + 1] - self.cum[i]
        t = 0.0 if span == 0 else (d - self.cum[i]) / span
        return lon1 + t * (lon2 - lon1), lat1 + t * (lat2 - lat1), bearing_deg(lon1, lat1, lon2, lat2)


def load_shapes() -> list[Shape]:
    if not ROUTES_GEOJSON.exists():
        raise SystemExit(f"{ROUTES_GEOJSON} not found: run etl/gtfs_to_geojson.py first.")
    data = json.loads(ROUTES_GEOJSON.read_text(encoding="utf-8"))
    return [Shape(f["properties"]["route_id"], f["properties"].get("direction_id", 0), f["geometry"]["coordinates"])
            for f in data["features"]]


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    shapes = load_shapes()
    # vehicles: [shape, vehicle_id, distance along the shape (m), speed (m/s)], spread along each shape
    vehicles = [
        [s, f"demo-{s.route_id}-{s.direction_id}-{k}", s.length * k / VEHICLES_PER_DIRECTION,
         random.uniform(*SPEED_KMH) / 3.6]
        for s in shapes for k in range(VEHICLES_PER_DIRECTION)
    ]
    log.info("simulating %d vehicles on %d shapes, every %d s", len(vehicles), len(shapes), TICK_S)
    client = connect_mqtt("stb-simulator")
    while True:
        now = time.time()
        for v in vehicles:
            shape, vehicle_id, distance, speed = v
            lon, lat, bearing = shape.at(distance)
            msg = position_message(vehicle_id, None, shape.route_id, shape.direction_id, lat, lon, round(bearing, 1), now)
            publish_json(client, TOPIC_DEMO.format(route_id=shape.route_id), msg)
            v[2] = distance + speed * TICK_S
        time.sleep(TICK_S)


if __name__ == "__main__":
    main()
