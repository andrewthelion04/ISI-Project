import logging
import os

from flask import Flask

from .db import Base, Session, engine


def create_app() -> Flask:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    app = Flask(__name__)

    from .api import api
    from .ws import sock

    app.register_blueprint(api)
    sock.init_app(app)

    @app.teardown_appcontext
    def remove_session(exc=None):
        Session.remove()

    @app.cli.command("init-db")
    def init_db():
        """Create all tables (dev only)."""
        from . import models  # noqa: F401
        Base.metadata.create_all(engine)
        print("Tables created.")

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
        # TODO: periodic job that recomputes segment_speeds from vehicle_positions

    return app
