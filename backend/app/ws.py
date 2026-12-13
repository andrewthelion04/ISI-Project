"""Standard WebSocket endpoints (flask-sock, not Socket.IO). Channels are separate on purpose."""
import json
import logging

from flask_sock import Sock

from . import realtime

sock = Sock()
log = logging.getLogger("ws")


def _stream_layer_handshake(ws) -> None:
    """ArcGIS StreamLayer (custom webSocketUrl) handshake, SDK 5.x.

    On connect the client sends {"filter", "outFields", "format": "json", "spatialReference": {"wkid"}}
    and closes the socket unless the FIRST message it receives echoes format = "json" and the same
    wkid (the wkid of the map view, 102100 = Web Mercator). Features must then be in that spatial
    reference: the SDK does not reproject stream features.
    """
    try:
        hello = json.loads(ws.receive(timeout=10) or "{}")
    except (TypeError, ValueError):
        hello = {}
    wkid = (hello.get("spatialReference") or {}).get("wkid")
    if wkid not in realtime.WEB_MERCATOR_WKIDS:
        log.warning("StreamLayer asked for wkid %s; /ws/vehicles only serves Web Mercator", wkid)
    ws.send(json.dumps({"format": "json", "spatialReference": {"wkid": wkid}, "filter": hello.get("filter")}))


def _hold(channel: str, ws) -> None:
    realtime.register(channel, ws)
    try:
        while ws.receive() is not None:  # server -> client only; ignore incoming
            pass
    finally:
        realtime.unregister(channel, ws)


@sock.route("/ws/vehicles")
def ws_vehicles(ws):
    # Register for broadcasts only after the handshake, so no feature reaches the client first.
    _stream_layer_handshake(ws)
    _hold("vehicles", ws)


@sock.route("/ws/alerts")
def ws_alerts(ws):
    _hold("alerts", ws)
