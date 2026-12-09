"""Standard WebSocket endpoints (flask-sock, not Socket.IO). Channels are separate on purpose."""
from flask_sock import Sock

from . import realtime

sock = Sock()


def _hold(channel: str, ws) -> None:
    realtime.register(channel, ws)
    try:
        while ws.receive() is not None:  # server -> client only; ignore incoming
            pass
    finally:
        realtime.unregister(channel, ws)


@sock.route("/ws/vehicles")
def ws_vehicles(ws):
    _hold("vehicles", ws)


@sock.route("/ws/alerts")
def ws_alerts(ws):
    _hold("alerts", ws)
