"""The v3 app: its page, holds, and its own prefix for the shared app API.

The model, live state, moments and locations are in ``app_api.py``, shared with
v2. Removing v3 means removing this file, templates/v3, frontend/src-v3 and
frontend/vite.v3.config.js.
"""

import json
import os
import time
from functools import lru_cache

from flask import Blueprint, abort, current_app, jsonify, render_template, request
from flask_login import current_user, login_required
from flask_socketio import emit

from thermostart import db
from thermostart.models import Device
from thermostart.ts import live
from thermostart.ts.routes import live_payload
from thermostart.ts.utils import Source
from thermostart.ui import app_api
from thermostart.ui.routes import v2_history

ui_v3 = Blueprint("ui_v3", __name__)

HOLD_MAX_HOURS = 24


# ── page ──


@lru_cache(maxsize=1)
def _manifest_path():
    static_folder = current_app.static_folder
    return os.path.join(static_folder, "v3", ".vite", "manifest.json")


def _read_manifest():
    path = _manifest_path()
    if not os.path.exists(path):
        abort(
            500,
            description=(
                "v3 frontend bundle not built. Run `cd services/web/frontend && "
                "npm install && npm run build:v3`."
            ),
        )
    with open(path, "r", encoding="utf-8") as f:
        manifest = json.load(f)
    entry = manifest.get("src-v3/main.jsx")
    if not entry:
        abort(500, description="v3 manifest missing src-v3/main.jsx entry")
    return entry["file"], list(entry.get("css", []))


@ui_v3.route("/ui/v3")
@login_required
def home():
    entry, css = _read_manifest()
    return render_template(
        "v3/index.html",
        v3_entry=entry,
        v3_css=css,
        initial_state=app_api.build_model(current_user),
        device_id=current_user.get_id(),
    )


# ── the shared app API under v3's prefix ──

for _name, _view, _methods in (
    ("model", app_api.model, ["GET"]),
    ("live", app_api.live_state, ["GET"]),
    ("history", v2_history, ["GET"]),
    ("moments", app_api.moments, ["GET"]),
    ("locations", app_api.locations, ["GET"]),
    ("account", app_api.account, ["PUT"]),
):
    ui_v3.add_url_rule(f"/ui/v3/api/{_name}", _name, _view, methods=_methods)


# ── holds ──


@ui_v3.route("/ui/v3/api/hold", methods=["PUT"])
@login_required
def hold():
    """Keep the app's setpoint: {"kind": "next" | "hours" | "forever", "hours": 3}.

    "next" is the thermostat's own behaviour (until the next switch) and clears
    any hold. A hold optionally carries "setpoint" in C; without it, it keeps
    the current target.
    """
    payload = request.get_json(silent=True) or {}
    kind = payload.get("kind")
    if kind not in ("next", "hours", "forever"):
        abort(400, description="kind must be next, hours or forever")
    device = db.session.get(Device, current_user.get_id())
    state = live.get(device.hardware_id)

    if kind == "next":
        state.hold = None
        _emit_live(device, state)
        return jsonify({"hold": None})

    until = None
    if kind == "hours":
        try:
            hours = float(payload.get("hours"))
        except (TypeError, ValueError):
            abort(400, description="hours missing")
        if not 0 < hours <= HOLD_MAX_HOURS:
            abort(400, description=f"hours must be 0 to {HOLD_MAX_HOURS}")
        until = time.time() + hours * 3600

    setpoint = device.target_temperature
    if payload.get("setpoint") is not None:
        try:
            setpoint = int(round(float(payload["setpoint"]) * 10))
        except (TypeError, ValueError, OverflowError):
            abort(400, description="invalid setpoint")
    if not 50 <= (setpoint or 0) <= 300:
        abort(400, description="setpoint must be 5.0 to 30.0")

    if device.source != Source.SERVER.value or setpoint != device.target_temperature:
        device.target_temperature = setpoint
        device.source = Source.SERVER.value
        device.ui_source = "api_temperature_setter"
        device.ui_synced = False
        db.session.commit()
        emit(
            "broadcast-thermostat",
            {"target_temperature": setpoint, "source": device.source},
            namespace="/",
            to=device.hardware_id,
        )
    state.hold = {"kind": kind, "until": until, "setpoint": setpoint}
    _emit_live(device, state)
    return jsonify({"hold": state.hold_payload()})


def _emit_live(device, state):
    emit("live", live_payload(device, state), namespace="/", to=device.hardware_id)
