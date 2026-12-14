"""In-memory realtime state: WebSocket clients, demo switch, latest Trip Updates."""
import json
import math
import threading

WEB_MERCATOR_WKIDS = (102100, 3857)
_EARTH_RADIUS_M = 6378137.0

_lock = threading.Lock()

state = {
    "demo": False,          # False -> real positions on /ws/vehicles, True -> simulated
    "trip_updates": {},     # trip_id -> latest stb/delays message (predicted arrivals of that trip)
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


def _to_web_mercator(lon: float, lat: float) -> tuple[float, float]:
    """WGS84 -> Web Mercator, for display only (never use these coordinates for distances)."""
    x = math.radians(lon) * _EARTH_RADIUS_M
    y = math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * _EARTH_RADIUS_M
    return x, y


def to_stream_feature(msg: dict) -> dict:
    """Translate an MQTT position message into a StreamLayer feature (vehicle_id = track id).

    Format checked against @arcgis/core 5.2 (WebSocketConnection): {"type": "featureResult" | "features",
    "features": [{geometry, attributes}]}; geometry in the view's spatial reference (Web Mercator).
    """
    x, y = _to_web_mercator(msg["lon"], msg["lat"])
    return {
        "type": "featureResult",
        "features": [{
            "geometry": {"x": x, "y": y},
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
