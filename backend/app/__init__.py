import logging
import os

import click

from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException

from .db import Base, Session, engine


def create_app() -> Flask:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    app = Flask(__name__)

    from .api import api
    from .ws import sock

    app.register_blueprint(api)
    sock.init_app(app)

    cors_origin = os.environ.get("CORS_ORIGIN", "http://localhost:4200")

    @app.after_request
    def add_cors_headers(response):
        # The Angular dev server (another origin) calls the API directly; preflight requests
        # (OPTIONS, sent because of the Authorization header) are answered by Flask automatically.
        if request.headers.get("Origin") == cors_origin:
            response.headers["Access-Control-Allow-Origin"] = cors_origin
            response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
            response.headers["Vary"] = "Origin"
        return response

    @app.errorhandler(HTTPException)
    def json_error(e: HTTPException):
        return jsonify({"error": e.name, "status": e.code, "message": e.description}), e.code

    @app.teardown_appcontext
    def remove_session(exc=None):
        Session.remove()

    @app.cli.command("init-db")
    def init_db():
        """Create all tables (dev only)."""
        from . import models  # noqa: F401
        Base.metadata.create_all(engine)
        print("Tables created.")

    @app.cli.command("route-speeds")
    @click.option("--days", default=7, show_default=True)
    def route_speeds_cmd(days):
        """Print the average speed per line and hour (same data as GET /stats/route-speeds)."""
        from .stats import route_speeds
        for r in route_speeds(days)["routes"]:
            hours = ", ".join(f"{h['hour']:02d}h {h['avg_speed_kmh']} km/h ({h['samples']})" for h in r["hours"])
            print(f"{r['short_name']:>4}: {hours}")

    @app.cli.command("set-role")
    @click.argument("email")
    @click.argument("role", type=click.Choice(["calator", "dispecer"]))
    def set_role(email, role):
        """Set the role of a user who has signed in at least once (GET /me creates the row)."""
        from .models import User
        user = Session.query(User).filter_by(email=email).one_or_none()
        if user is None:
            raise click.ClickException(f"{email} not in users: sign in once in the app (GET /me) first.")
        user.role = role
        Session.commit()
        print(f"{email}: {role}")

    @app.cli.command("compute-speeds")
    @click.option("--days", default=7, show_default=True)
    def compute_speeds(days):
        """Recompute segment_speeds and vehicle_positions.segment_id from the history (also runs periodically)."""
        from .speeds import compute
        print(compute(days))

    @app.cli.command("load-static")
    def load_static():
        """Load routes, stops and segments from etl/output (run the ETL first)."""
        from .static_data import load
        print("Loaded:", load())

    # Skip background services for CLI commands like `flask init-db`.
    if os.environ.get("STB_START_SERVICES", "1") == "1":
        from . import mqtt_listener
        from .auth import init_firebase

        init_firebase()
        mqtt_listener.start()
        from .speeds import start_periodic
        start_periodic()

    return app
