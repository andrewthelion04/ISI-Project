"""Simulator (demo mode): publishes fake positions along the real route shapes on stb/demo/{route_id}.

Uses the same message format as the collector. Demo positions are never stored in the database.
"""
import json
import logging
import time
from pathlib import Path

from common import TOPIC_DEMO, connect_mqtt, position_message, publish_json

log = logging.getLogger("simulator")

ROUTES_GEOJSON = Path(__file__).resolve().parent.parent / "etl" / "output" / "routes.geojson"
TICK_S = 5
VEHICLES_PER_ROUTE = 3


def load_shapes() -> list[dict]:
    """Returns [{route_id, direction_id, coords: [(lon, lat), ...]}] from the ETL output."""
    data = json.loads(ROUTES_GEOJSON.read_text())
    shapes = []
    for f in data["features"]:
        props = f["properties"]
        shapes.append({
            "route_id": props["route_id"],
            "direction_id": props.get("direction_id", 0),
            "coords": f["geometry"]["coordinates"],
        })
    return shapes


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    shapes = load_shapes()
    client = connect_mqtt("stb-simulator")
    step = 0
    while True:
        now = time.time()
        for s in shapes:
            n = len(s["coords"])
            for k in range(VEHICLES_PER_ROUTE):
                # TODO: move at a realistic speed (Haversine) instead of one shape point per tick
                lon, lat = s["coords"][(step + k * n // VEHICLES_PER_ROUTE) % n]
                vid = f"demo-{s['route_id']}-{s['direction_id']}-{k}"
                msg = position_message(vid, None, s["route_id"], s["direction_id"], lat, lon, None, now)
                publish_json(client, TOPIC_DEMO.format(route_id=s["route_id"]), msg)
        step += 1
        time.sleep(TICK_S)


if __name__ == "__main__":
    main()
