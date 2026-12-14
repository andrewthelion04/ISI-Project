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
    iso_utc,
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
    """One message per trip on stb/delays, with the predicted arrival at each remaining stop.

    The TPBI feed gives absolute times (arrival.time) and no delay, so delay_s is null for now.
    """
    url = os.environ.get("GTFS_RT_TRIP_UPDATES_URL")
    if not url:
        return
    feed = fetch_feed(url)
    published = 0
    for entity in feed.entity:
        if not entity.HasField("trip_update"):
            continue
        tu = entity.trip_update
        if routes and tu.trip.route_id not in routes:
            continue
        stops = []
        for stu in tu.stop_time_update:
            event = stu.arrival if stu.HasField("arrival") else stu.departure if stu.HasField("departure") else None
            if event is None or not stu.stop_id:
                continue
            stops.append({
                "stop_id": stu.stop_id,
                "stop_sequence": stu.stop_sequence if stu.HasField("stop_sequence") else None,
                "arrival_time": iso_utc(event.time) if event.HasField("time") else None,
                "delay_s": event.delay if event.HasField("delay") else None,
            })
        msg = {
            "trip_id": tu.trip.trip_id,
            "route_id": tu.trip.route_id,
            "direction_id": tu.trip.direction_id if tu.trip.HasField("direction_id") else directions.get(tu.trip.trip_id),
            "start_date": tu.trip.start_date or None,
            "vehicle_id": tu.vehicle.id or None,
            "timestamp": iso_utc(tu.timestamp or feed.header.timestamp),
            "stops": stops,
        }
        publish_json(client, TOPIC_DELAYS, msg)
        published += 1
    log.info("trip updates: header.timestamp=%s, %d entities, %d published",
             feed.header.timestamp, len(feed.entity), published)


def _ro_text(translated) -> str:
    """Romanian translation of a GTFS-RT TranslatedString (first one if there is no 'ro')."""
    texts = {t.language: t.text for t in translated.translation}
    return texts.get("ro") or next(iter(texts.values()), "")


def publish_service_alerts(client, routes: set[str], directions: dict[str, int]) -> None:
    """One message per alert that concerns a tracked line, on stb/alerts.

    Published at every poll: the backend stores and forwards an alert only the first time.
    """
    url = os.environ.get("GTFS_RT_SERVICE_ALERTS_URL")
    if not url:
        return
    feed = fetch_feed(url)
    published = 0
    for entity in feed.entity:
        if not entity.HasField("alert"):
            continue
        alert = entity.alert
        route_ids = sorted({ie.route_id for ie in alert.informed_entity if ie.route_id} & routes)
        if not route_ids:
            continue
        publish_json(client, TOPIC_ALERTS, {
            "alert_id": entity.id,
            "route_ids": route_ids,
            "header": _ro_text(alert.header_text),
            "description": _ro_text(alert.description_text),
        })
        published += 1
    log.info("service alerts: %d entities, %d published", len(feed.entity), published)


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
