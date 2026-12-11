"""The v3 app: page, model and the endpoints it needs beyond v2.

Everything here works without a database migration. State that has no column
lives in ``thermostart.ts.live`` (memory, one gunicorn worker).
"""

import json
import os
import time
from datetime import datetime, timedelta, timezone
from functools import lru_cache

from flask import Blueprint, abort, current_app, jsonify, render_template, request
from flask_login import current_user, login_required
from flask_socketio import emit

from thermostart import db
from thermostart.config import Config
from thermostart.models import Device, Location, ParsedMessage
from thermostart.ts import live
from thermostart.ts.routes import TOMORROW_APIKEY, live_payload
from thermostart.ts.utils import Source
from thermostart.ui.routes import _build_thermostat_payload, v2_history

ui_v3 = Blueprint("ui_v3", __name__)

HOLD_MAX_HOURS = 24
# Messages the capability map is seeded from after a restart (~30 minutes).
SEED_ROWS = 300
MOMENTS_CACHE_SECONDS = 120
_moments_cache = {}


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
        initial_state=build_model(current_user),
        device_id=current_user.get_id(),
    )


# ── model ──


def _seed_capabilities(device, state):
    """Fill the capability map from the last stored messages, once per process.

    Ordered by timestamp so the (device, timestamp) index serves it: ordering
    by id made SQLite sort every row of the device (23 s on a copy of this
    house's database), which would lock out the thermostat.
    """
    if state.seeded:
        return
    state.seeded = True
    if not device.log_opentherm:
        return
    columns = [getattr(ParsedMessage, key) for key in live.OT_KINDS]
    rows = (
        db.session.query(*columns)
        .filter(ParsedMessage.device_hardware_id == device.hardware_id)
        .order_by(ParsedMessage.timestamp.desc())
        .limit(SEED_ROWS)
        .all()
    )
    for row in rows:
        values = dict(zip(live.OT_KINDS, row))
        # Short requests without OpenTherm fields are stored with oo 0 and no
        # ot0 (ts/utils.py parse_message); they say nothing about the boiler.
        if values.get("ot0"):
            state.observe_ot(values)


def _location(device):
    location = db.session.get(Location, device.location_id)
    if location is None:
        return None
    return {
        "id": location.id,
        "country": location.country,
        "city": location.city,
        "timezone": location.timezone,
    }


def build_model(device):
    """v2's thermostat payload plus what v3 shows on top of it."""
    state = live.get(device.hardware_id)
    _seed_capabilities(device, state)
    model = _build_thermostat_payload(device)
    model.update(
        hardware_id=device.hardware_id,
        location=_location(device),
        live=live_payload(device, state),
        capabilities=state.capabilities(),
        outside_source=_outside_source(device, state),
        cal_version=device.cal_version,
        server_version=Config.TS_SERVER_VERSION,
        ui_choices=["v3", "v2", "classic"],
    )
    return model


def _outside_source(device, state):
    if state.capabilities().get("ot27") == "yes":
        return "boiler"
    if TOMORROW_APIKEY:
        return "weather"
    return None


@ui_v3.route("/ui/v3/api/model")
@login_required
def model():
    return jsonify(build_model(current_user))


@ui_v3.route("/ui/v3/api/live")
@login_required
def live_state():
    device = db.session.get(Device, current_user.get_id())
    return jsonify(live_payload(device))


# Same data as v2; v3 uses its own prefix so the app only talks to /ui/v3/api.
ui_v3.add_url_rule("/ui/v3/api/history", "history", v2_history)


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


# ── account ──


@ui_v3.route("/ui/v3/api/account", methods=["PUT"])
@login_required
def account():
    """Change the thermostat's city without retyping the password.

    The password is also the thermostat's encryption key, so v3 never changes it.
    """
    payload = request.get_json(silent=True) or {}
    try:
        location_id = int(payload.get("location_id"))
    except (TypeError, ValueError):
        abort(400, description="location_id missing")
    location = db.session.get(Location, location_id)
    if location is None:
        abort(400, description="unknown location")
    device = db.session.get(Device, current_user.get_id())
    if device.location_id != location.id:
        device.location_id = location.id
        # Fetch the outside temperature for the new place on the next poll.
        device.outside_temperature_timestamp = 0
        db.session.commit()
    return jsonify({"location": _location(device)})


@ui_v3.route("/ui/v3/api/locations")
@login_required
def locations():
    """Countries, or the cities of one country (?country=Netherlands)."""
    country = request.args.get("country")
    if not country:
        rows = (
            db.session.query(Location.country)
            .distinct()
            .order_by(Location.country)
            .all()
        )
        return jsonify({"countries": [row[0] for row in rows if row[0]]})
    rows = (
        db.session.query(Location.id, Location.city)
        .filter(Location.country == country)
        .order_by(Location.city)
        .all()
    )
    return jsonify({"cities": [{"id": row[0], "city": row[1]} for row in rows]})


# ── notable moments ──


@ui_v3.route("/ui/v3/api/moments")
@login_required
def moments():
    """What happened in the last 24 hours, from the stored messages.

    The 15-minute history buckets are too coarse for "warm by 07:37", so this
    reads the raw rows of one day (about 14,000, 18 ms on the index). Cached
    for two minutes per thermostat.
    """
    device = db.session.get(Device, current_user.get_id())
    if not device.log_opentherm:
        return jsonify({"available": False, "events": []})
    now = time.time()
    cached = _moments_cache.get(device.hardware_id)
    if cached and now - cached[0] < MOMENTS_CACHE_SECONDS:
        return jsonify(cached[1])
    end = datetime.now(timezone.utc).replace(tzinfo=None)
    start = end - timedelta(hours=24)
    rows = (
        db.session.query(
            ParsedMessage.timestamp,
            ParsedMessage.pv,
            ParsedMessage.csv,
            ParsedMessage.src,
            ParsedMessage.ot0,
            ParsedMessage.hv,
            ParsedMessage.oo,
        )
        .filter(ParsedMessage.device_hardware_id == device.hardware_id)
        .filter(ParsedMessage.timestamp >= start)
        .order_by(ParsedMessage.timestamp)
        .all()
    )
    result = compute_moments(rows, device.predefined_temperatures or {})
    result.update(
        available=True,
        start=start.replace(tzinfo=timezone.utc).timestamp(),
        end=end.replace(tzinfo=timezone.utc).timestamp(),
    )
    _moments_cache[device.hardware_id] = (now, result)
    return jsonify(result)


def _burning_rows(rows):
    """Per row: is the boiler burning (True/False), or None when unknown.

    rows: (timestamp, pv, csv, src[, ot0, hv, oo]). OpenTherm installs: the
    flame bit of ID 0; rows without ot0 (short requests, stored with oo 0) say
    nothing. On/off installs (no row with OpenTherm data): hv, the boiler
    output.
    """
    opentherm = any(len(r) > 4 and r[4] and r[6] == 1 for r in rows)
    result = []
    for r in rows:
        if len(r) <= 4:
            result.append(None)
            continue
        ot0, hv = r[4], r[5]
        if opentherm:
            try:
                value = int(str(ot0), 16) if ot0 else None
            except ValueError:
                value = None
            result.append(None if value in (None, 0xDEAD) else bool(value & 0x08))
        else:
            result.append(None if hv is None else hv == 1)
    return result


def _minutes(rows):
    """Average the ~6 s polls per minute: [(epoch_minute, pv, csv, src, burn)].

    burn is the share of the minute's polls with the boiler burning (0..1),
    or None when unknown.
    """
    burning = _burning_rows(rows)
    buckets = {}
    for row, burn in zip(rows, burning):
        stamp, pv, csv, src = row[:4]
        if pv is None or csv is None or pv <= 0 or csv <= 0:
            continue  # init requests store sv/csv 0
        minute = int(stamp.replace(tzinfo=timezone.utc).timestamp() // 60)
        bucket = buckets.setdefault(minute, [0, 0, csv, src, 0, 0])
        bucket[0] += pv
        bucket[1] += 1
        bucket[2] = csv
        bucket[3] = src
        if burn is not None:
            bucket[4] += 1 if burn else 0
            bucket[5] += 1
    return [
        (minute * 60, total / count, csv, src, (on / known) if known else None)
        for minute, (total, count, csv, src, on, known) in sorted(buckets.items())
    ]


def _program_for(setpoint, src, programs):
    """The program a schedule setpoint belongs to, or None (app, wall unit)."""
    if src not in (Source.STD_WEEK.value, Source.EXCEPTION.value):
        return None
    matches = [key for key, value in programs.items() if value == setpoint]
    return matches[0] if len(matches) == 1 else None


def compute_moments(rows, programs):
    """Warm-ups, cold despite heating, brief dips, coolest and warmest moment.

    rows: (timestamp naive UTC, pv tenths, csv tenths, src[, ot0, hv, oo]),
    oldest first. All temperatures in the result are in C, times epoch seconds.
    """
    points = _minutes(rows)
    events = []
    if not points:
        return {"events": events, "coolest": None, "warmest": None, "brief_dips": 0}

    # Warm-ups: the setpoint rises by 0.5 C or more; then the first minute the
    # room is within 0.1 C of it, unless the setpoint changes again first.
    rise = None
    for i in range(1, len(points)):
        t, pv, csv, src = points[i][:4]
        prev_csv = points[i - 1][2]
        if csv - prev_csv >= 5 and points[i - 1][1] >= csv - 1:
            # The room is already that warm: no warm-up to report.
            if rise and not rise["reached"]:
                events.append(_not_reached(rise, points[i - 1]))
            rise = None
        elif csv - prev_csv >= 5:
            if rise and not rise["reached"]:
                events.append(_not_reached(rise, points[i - 1]))
            rise = {
                "t": t,
                "setpoint": csv,
                "room": points[i - 1][1],
                "program": _program_for(csv, src, programs),
                "reached": False,
                "best": pv,
            }
            events.append(
                {
                    "kind": "heating_started",
                    "t": t,
                    "program": rise["program"],
                    "setpoint": csv / 10,
                    "room": round(rise["room"] / 10, 1),
                }
            )
        elif rise and csv != rise["setpoint"]:
            if not rise["reached"]:
                events.append(_not_reached(rise, points[i - 1]))
            rise = None
        if rise and not rise["reached"]:
            rise["best"] = max(rise["best"], pv)
            if pv >= rise["setpoint"] - 1:
                rise["reached"] = True
                events.append(
                    {
                        "kind": "reached",
                        "t": t,
                        "program": rise["program"],
                        "setpoint": rise["setpoint"] / 10,
                        "minutes": round((t - rise["t"]) / 60),
                    }
                )

    events.extend(_cold_despite_heating(points))
    events.sort(key=lambda e: e["t"])

    coolest = min(points, key=lambda p: p[1])
    warmest = max(points, key=lambda p: p[1])
    return {
        "events": events,
        "coolest": {"t": coolest[0], "room": round(coolest[1] / 10, 1)},
        "warmest": {"t": warmest[0], "room": round(warmest[1] / 10, 1)},
        "brief_dips": _brief_dips(points),
    }


def _not_reached(rise, last_point):
    return {
        "kind": "not_reached",
        "t": last_point[0],
        "program": rise["program"],
        "setpoint": rise["setpoint"] / 10,
        "best": round(rise["best"] / 10, 1),
        "minutes": round((last_point[0] - rise["t"]) / 60),
    }


# Thresholds from 400 days of this house's history (research/DROPS.md in the
# homeserver project): a fall of 0.4 C in 30 minutes happens ~23 times a day,
# mostly the room coming back down after a burn overshoots; this rule fired
# 5 times in 400 days.
COLD_BELOW = 10  # tenths below the setpoint
COLD_MINUTES = 20
COLD_BURN_SHARE = 0.5
COLD_STEADY_MINUTES = 60  # setpoint unchanged this long
COLD_GAP_MINUTES = 120  # at most one event per two hours
DIP_FALL = 10  # tenths
DIP_MINUTES = 10
DIP_GAP_MINUTES = 30


def _cold_despite_heating(points):
    """The room stays 1.0 C or more below the setpoint for 20 minutes while the
    boiler burns at least half of that time, with the setpoint unchanged for an
    hour: heat is going somewhere (a door or window open?). One event per
    episode, at most one per two hours.
    """
    by_t = {p[0]: p for p in points}
    events = []
    episode = None
    last_end = None
    for p in points:
        t, _, csv = p[0], p[1], p[2]
        window = [by_t.get(t - 60 * k) for k in range(COLD_MINUTES)]
        steady = [by_t.get(t - 60 * k) for k in range(COLD_STEADY_MINUTES)]
        known = [x for x in steady if x is not None]
        ok = (
            all(w is not None for w in window)
            and len(known) >= COLD_STEADY_MINUTES - 5
            and all(x[2] == csv for x in known)
            and all(w[1] <= w[2] - COLD_BELOW for w in window)
            and sum(w[4] or 0 for w in window) >= COLD_BURN_SHARE * COLD_MINUTES
        )
        if not ok:
            if episode is not None:
                last_end = episode["t"] + episode["minutes"] * 60
            episode = None
            continue
        if episode is None:
            start = t - 60 * (COLD_MINUTES - 1)
            if last_end is not None and start - last_end < COLD_GAP_MINUTES * 60:
                continue
            episode = {
                "kind": "cold_despite_heating",
                "t": start,
                "setpoint": csv / 10,
                "room": round(min(w[1] for w in window) / 10, 1),
                "minutes": COLD_MINUTES,
            }
            events.append(episode)
        else:
            episode["minutes"] = round((t - episode["t"]) / 60) + 1
            episode["room"] = min(episode["room"], round(p[1] / 10, 1))
    return events


def _brief_dips(points):
    """Count falls of 1.0 C or more within 10 minutes (episodes 30 minutes
    apart). Here mostly an outside door near the thermostat, back within about
    ten minutes; shown as plain information, not as a warning.
    """
    by_t = {p[0]: p for p in points}
    count = 0
    last = None
    for p in points:
        t = p[0]
        earlier = [by_t.get(t - 60 * k) for k in range(1, DIP_MINUTES + 1)]
        peak = max((e[1] for e in earlier if e is not None), default=None)
        if peak is None or peak - p[1] < DIP_FALL:
            continue
        if last is None or t - last >= DIP_GAP_MINUTES * 60:
            count += 1
        last = t
    return count
