"""In-memory realtime state: WebSocket clients, demo switch, latest Trip Updates."""
import json
import threading

_lock = threading.Lock()

state = {
    "demo": False,          # False -> real positions on /ws/vehicles, True -> simulated
    "trip_updates": {},     # (trip_id, stop_id) -> latest delay message
}

_clients: dict[str, set] = {"vehicles": set(), "alerts": set()}


def register(channel: str, ws) -> None:
    with _lock:
        _clients[channel].add(ws)


def unregister(channel: str, ws) -> None:
    with _lock:
        _clients[channel].discard(ws)


def broadcast(channel: str, payload: dict) -> None:
    data = json.dumps(payload)
    with _lock:
        clients = list(_clients[channel])
    for ws in clients:
        try:
            ws.send(data)
        except Exception:
            unregister(channel, ws)


def to_stream_feature(msg: dict) -> dict:
    """Translate an MQTT position message into a StreamLayer feature (vehicle_id = track id).

    TODO: verify the exact message format expected by StreamLayer.webSocketUrl
    for the SDK version used in the frontend.
    """
    return {
        "type": "featureResult",
        "features": [{
            "geometry": {"x": msg["lon"], "y": msg["lat"], "spatialReference": {"wkid": 4326}},
            "attributes": {
                "vehicle_id": msg["vehicle_id"],
                "trip_id": msg["trip_id"],
                "route_id": msg["route_id"],
                "direction_id": msg["direction_id"],
                "bearing": msg["bearing"],
                "timestamp": msg["timestamp"],
            },
        }],
    }
