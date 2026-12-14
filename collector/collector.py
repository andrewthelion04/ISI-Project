"""Collector: pulls TPBI GTFS-RT feeds over HTTP and publishes them on MQTT (pull -> push).

Run continuously so position history accumulates.
"""
import csv
import logging
import os
import time
from pathlib import Path

import requests
from google.transit import gtfs_realtime_pb2

from common import (
    TOPIC_ALERTS,
    TOPIC_DELAYS,
    TOPIC_VEHICLES,
    connect_mqtt,
    position_message,
    publish_json,
    tracked_routes,
)

log = logging.getLogger("collector")

TRIPS_CSV = Path(__file__).resolve().parent.parent / "etl" / "output" / "trips.csv"


def load_trip_directions() -> dict[str, int]:
    """trip_id -> direction_id from GTFS static (written by etl/gtfs_to_geojson.py).

    The realtime feed leaves direction_id empty; trip_id always matches trips.txt.
    """
    if not TRIPS_CSV.exists():
        log.warning("%s not found (run the ETL): direction_id will be null", TRIPS_CSV)
        return {}
    with open(TRIPS_CSV, newline="", encoding="utf-8") as f:
        return {row["trip_id"]: int(row["direction_id"]) for row in csv.DictReader(f)}


def fetch_feed(url: str) -> gtfs_realtime_pb2.FeedMessage:
    resp = requests.get(url, timeout=15)
    resp.raise_for_status()  # TODO: check whether TPBI answers 401/403 (API key needed?)
    feed = gtfs_realtime_pb2.FeedMessage()
    feed.ParseFromString(resp.content)
    return feed


def publish_vehicle_positions(client, routes: set[str], directions: dict[str, int]) -> None:
    feed = fetch_feed(os.environ["GTFS_RT_VEHICLE_POSITIONS_URL"])
    published = unknown_trip = 0
    for entity in feed.entity:
        if not entity.HasField("vehicle"):
            continue
        v = entity.vehicle
        route_id = v.trip.route_id
        if routes and route_id not in routes:
            continue
        msg = position_message(
            vehicle_id=v.vehicle.id or entity.id,
            trip_id=v.trip.trip_id or None,
            route_id=route_id,
            direction_id=v.trip.direction_id if v.trip.HasField("direction_id") else directions.get(v.trip.trip_id),
            lat=v.position.latitude,
            lon=v.position.longitude,
            bearing=v.position.bearing if v.position.HasField("bearing") else None,
            ts_posix=v.timestamp or feed.header.timestamp,
        )
        publish_json(client, TOPIC_VEHICLES.format(route_id=route_id), msg)
        published += 1
        unknown_trip += msg["direction_id"] is None
    log.info("vehicle positions: header.timestamp=%s, %d entities, %d published, %d without direction",
             feed.header.timestamp, len(feed.entity), published, unknown_trip)


def publish_trip_updates(client, routes: set[str], directions: dict[str, int]) -> None:
    url = os.environ.get("GTFS_RT_TRIP_UPDATES_URL")
    if not url:
        return
    # TODO: parse TripUpdate.stop_time_update and publish one message per (trip_id, stop_id) on TOPIC_DELAYS
    _ = (client, routes, TOPIC_DELAYS)


def publish_service_alerts(client, routes: set[str], directions: dict[str, int]) -> None:
    # TODO: parse Alert entities (informed_entity.route_id, header_text) and publish on TOPIC_ALERTS
    _ = (client, routes, TOPIC_ALERTS)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    interval = int(os.environ.get("POLL_INTERVAL_S", 30))
    routes = tracked_routes()
    directions = load_trip_directions()
    log.info("tracked routes: %s, %d static trips", sorted(routes), len(directions))
    client = connect_mqtt("stb-collector")
    while True:
        for step in (publish_vehicle_positions, publish_trip_updates, publish_service_alerts):
            try:
                step(client, routes, directions)
            except Exception:
                log.exception("%s failed", step.__name__)
        time.sleep(interval)


if __name__ == "__main__":
    main()
