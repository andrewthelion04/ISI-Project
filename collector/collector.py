"""Collector: pulls TPBI GTFS-RT feeds over HTTP and publishes them on MQTT (pull -> push).

Run continuously so position history accumulates.
"""
import logging
import os
import time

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


def fetch_feed(url: str) -> gtfs_realtime_pb2.FeedMessage:
    resp = requests.get(url, timeout=15)
    resp.raise_for_status()  # TODO: check whether TPBI answers 401/403 (API key needed?)
    feed = gtfs_realtime_pb2.FeedMessage()
    feed.ParseFromString(resp.content)
    return feed


def publish_vehicle_positions(client, routes: set[str]) -> None:
    feed = fetch_feed(os.environ["GTFS_RT_VEHICLE_POSITIONS_URL"])
    log.info("vehicle positions: header.timestamp=%s, %d entities", feed.header.timestamp, len(feed.entity))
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
            direction_id=v.trip.direction_id if v.trip.HasField("direction_id") else None,
            lat=v.position.latitude,
            lon=v.position.longitude,
            bearing=v.position.bearing if v.position.HasField("bearing") else None,
            ts_posix=v.timestamp or feed.header.timestamp,
        )
        publish_json(client, TOPIC_VEHICLES.format(route_id=route_id), msg)


def publish_trip_updates(client, routes: set[str]) -> None:
    url = os.environ.get("GTFS_RT_TRIP_UPDATES_URL")
    if not url:
        return
    # TODO: parse TripUpdate.stop_time_update and publish one message per (trip_id, stop_id) on TOPIC_DELAYS
    _ = (client, routes, TOPIC_DELAYS)


def publish_service_alerts(client, routes: set[str]) -> None:
    # TODO: parse Alert entities (informed_entity.route_id, header_text) and publish on TOPIC_ALERTS
    _ = (client, routes, TOPIC_ALERTS)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    interval = int(os.environ.get("POLL_INTERVAL_S", 30))
    routes = tracked_routes()
    client = connect_mqtt("stb-collector")
    while True:
        for step in (publish_vehicle_positions, publish_trip_updates, publish_service_alerts):
            try:
                step(client, routes)
            except Exception:
                log.exception("%s failed", step.__name__)
        time.sleep(interval)


if __name__ == "__main__":
    main()
