"""Subscribes to the broker, stores real positions and forwards to WebSocket clients."""
import json
import logging
import os
import time
from collections import Counter
from datetime import datetime

import paho.mqtt.client as mqtt
from sqlalchemy.dialects.postgresql import insert

from . import alerts, arrivals, punctuality, realtime
from .db import Session
from .models import VehiclePosition

log = logging.getLogger("mqtt")

SUBSCRIPTIONS = ["stb/vehicles/+", "stb/demo/+", "stb/delays", "stb/alerts"]
SUMMARY_EVERY_S = 300

# vehicle_id -> timestamp of the last stored position: the feed repeats a position until the
# vehicle reports again, so the same (vehicle_id, timestamp) arrives several times.
_last_saved: dict[str, str] = {}
_counts: Counter = Counter()
_last_summary = time.monotonic()


def _on_connect(client, userdata, flags, reason_code, properties):
    for topic in SUBSCRIPTIONS:
        client.subscribe(topic, qos=0)
    log.info("MQTT connected (%s), subscribed to %s", reason_code, SUBSCRIPTIONS)


def _on_message(client, userdata, message):
    topic = message.topic
    try:
        msg = json.loads(message.payload)
        if topic.startswith("stb/vehicles/"):
            # The live map must not depend on the database: broadcast first, store separately.
            if not realtime.state["demo"]:
                realtime.broadcast("vehicles", realtime.to_stream_feature(msg))
            _save_position(msg)
        elif topic.startswith("stb/demo/"):
            # Demo positions are never stored.
            if realtime.state["demo"]:
                realtime.broadcast("vehicles", realtime.to_stream_feature(msg))
        elif topic == "stb/delays":
            realtime.state["trip_updates"][msg["trip_id"]] = msg
            _counts["delays"] += punctuality.record(msg)
        elif topic == "stb/alerts":
            # Stored and pushed on /ws/alerts only the first time (the collector repeats it every poll).
            _counts["alerts"] += alerts.store_tpbi(msg)
    except Exception:
        log.exception("failed to handle message on %s", topic)
    _log_summary()


def _save_position(msg: dict) -> None:
    if _last_saved.get(msg["vehicle_id"]) == msg["timestamp"]:
        _counts["duplicate"] += 1
        return
    # segment_id is assigned later, in batch, from the history (speeds.py).
    stmt = insert(VehiclePosition).values(
        vehicle_id=msg["vehicle_id"],
        trip_id=msg["trip_id"],
        route_id=msg["route_id"],
        direction_id=msg["direction_id"],
        lat=msg["lat"],
        lon=msg["lon"],
        recorded_at=datetime.fromisoformat(msg["timestamp"].replace("Z", "+00:00")),
    ).on_conflict_do_nothing(index_elements=["vehicle_id", "recorded_at"])
    try:
        inserted = Session.execute(stmt).rowcount
        Session.commit()
        _last_saved[msg["vehicle_id"]] = msg["timestamp"]
        _counts["saved" if inserted else "duplicate"] += 1
    except Exception:
        Session.rollback()
        _counts["failed"] += 1
        log.exception("failed to store position of vehicle %s (route %s)", msg.get("vehicle_id"), msg.get("route_id"))
    finally:
        Session.remove()


def _log_summary() -> None:
    global _last_summary
    if time.monotonic() - _last_summary >= SUMMARY_EVERY_S:
        _last_summary = time.monotonic()
        log.info("positions and delays stored in the last %d s: %s", SUMMARY_EVERY_S, dict(_counts))
        _counts.clear()
        arrivals.prune_stale()
        log.info("trip updates in memory: %d", len(realtime.state["trip_updates"]))


def start() -> mqtt.Client:
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="stb-backend")
    client.username_pw_set(os.environ["RABBITMQ_USER"], os.environ["RABBITMQ_PASSWORD"])
    client.on_connect = _on_connect
    client.on_message = _on_message
    # connect_async + loop_start: the backend starts even if the broker is down and reconnects later.
    client.connect_async(os.environ.get("MQTT_HOST", "localhost"), int(os.environ.get("MQTT_PORT", 1883)))
    client.loop_start()
    return client
