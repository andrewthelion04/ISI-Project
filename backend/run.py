import os
from pathlib import Path

from dotenv import load_dotenv

# Before importing the app: app.db reads DATABASE_URL at import time.
load_dotenv(Path(__file__).resolve().parents[1] / ".env")

from app import create_app  # noqa: E402

app = create_app()

if __name__ == "__main__":
    # use_reloader=False: the reloader would start the MQTT listener twice.
    # PORT: on macOS port 5000 is taken by AirPlay Receiver; set PORT=5001 there.
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=True, use_reloader=False)
