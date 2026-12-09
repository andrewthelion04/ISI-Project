"""Subscribes to the broker, stores real positions and forwards to WebSocket clients."""
import json
import logging
import os
from datetime import datetime

import paho.mqtt.client as mqtt

from . import realtime
from .db import Session
from .models import VehiclePosition

log = logging.getLogger("mqtt")

SUBSCRIPTIONS = ["stb/vehicles/+", "stb/demo/+", "stb/delays", "stb/alerts"]


def _on_connect(client, userdata, flags, reason_code, properties):
    for topic in SUBSCRIPTIONS:
        client.subscribe(topic, qos=0)
    log.info("MQTT connected, subscribed to %s", SUBSCRIPTIONS)


def _on_message(client, userdata, message):
    try:
        msg = json.loads(message.payload)
        topic = message.topic
        if topic.startswith("stb/vehicles/"):
            _save_position(msg)
            if not realtime.state["demo"]:
                realtime.broadcast("vehicles", realtime.to_stream_feature(msg))
        elif topic.startswith("stb/demo/"):
            # Demo positions are never stored.
            if realtime.state["demo"]:
                realtime.broadcast("vehicles", realtime.to_stream_feature(msg))
        elif topic == "stb/delays":
            realtime.state["trip_updates"][(msg["trip_id"], msg["stop_id"])] = msg
            # TODO: upsert into arrival_delays (UNIQUE trip_id, stop_id, service_date)
        elif topic == "stb/alerts":
            # TODO: store in alerts (source = tpbi) if new
            realtime.broadcast("alerts", msg)
    except Exception:
        log.exception("failed to handle message on %s", message.topic)


def _save_position(msg: dict) -> None:
    pos = VehiclePosition(
        vehicle_id=msg["vehicle_id"],
        trip_id=msg["trip_id"],
        route_id=msg["route_id"],
        direction_id=msg["direction_id"],
        segment_id=None,  # TODO: assign segment from trip + direction + nearest segment
        lat=msg["lat"],
        lon=msg["lon"],
        recorded_at=datetime.fromisoformat(msg["timestamp"].replace("Z", "+00:00")),
    )
    try:
        Session.add(pos)
        Session.commit()
    finally:
        Session.remove()


def start() -> mqtt.Client:
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="stb-backend")
    client.username_pw_set(os.environ["RABBITMQ_USER"], os.environ["RABBITMQ_PASSWORD"])
    client.on_connect = _on_connect
    client.on_message = _on_message
    client.connect(os.environ.get("MQTT_HOST", "localhost"), int(os.environ.get("MQTT_PORT", 1883)))
    client.loop_start()
    return client
