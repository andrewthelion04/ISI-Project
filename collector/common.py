"""Shared by collector and simulator: MQTT connection and the position message contract.

The position message format is a contract between collector, simulator and backend.
Do not change it without agreement from both team members (see CLAUDE.md).
"""
import json
import os
from datetime import datetime, timezone
from pathlib import Path

import paho.mqtt.client as mqtt
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

TOPIC_VEHICLES = "stb/vehicles/{route_id}"
TOPIC_DEMO = "stb/demo/{route_id}"
TOPIC_DELAYS = "stb/delays"
TOPIC_ALERTS = "stb/alerts"


def tracked_routes() -> set[str]:
    raw = os.environ.get("TRACKED_ROUTES", "")
    return {r.strip() for r in raw.split(",") if r.strip()}


def connect_mqtt(client_id: str) -> mqtt.Client:
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
    client.username_pw_set(os.environ["RABBITMQ_USER"], os.environ["RABBITMQ_PASSWORD"])
    client.connect(os.environ.get("MQTT_HOST", "localhost"), int(os.environ.get("MQTT_PORT", 1883)))
    client.loop_start()
    return client


def iso_utc(ts_posix: int) -> str:
    """GTFS-RT POSIX timestamp -> ISO 8601 UTC string, as used in every MQTT message."""
    return datetime.fromtimestamp(ts_posix, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def position_message(vehicle_id, trip_id, route_id, direction_id, lat, lon, bearing, ts_posix) -> dict:
    return {
        "vehicle_id": str(vehicle_id),
        "trip_id": trip_id,
        "route_id": str(route_id),
        "direction_id": direction_id,
        "lat": lat,
        "lon": lon,
        "bearing": bearing,
        "timestamp": iso_utc(ts_posix),
    }


def publish_json(client: mqtt.Client, topic: str, payload: dict, qos: int = 0) -> None:
    client.publish(topic, json.dumps(payload), qos=qos)
