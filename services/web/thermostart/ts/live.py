"""Live state per thermostat that has no database column.

The thermostat polls about every 6 s. What it reports there, and a few things
the app sets, are kept here in memory instead of in new columns:

- when the thermostat last checked in, and the calendar version it reports;
- ``hv``, the boiler line output (the boiler on/off command in on/off mode);
- which OpenTherm IDs the boiler answers (the capability map);
- the boiler error and control state from ``hlp``;
- a "hold" set from the app (keep a setpoint for N hours, or until changed).

The production server runs a single gunicorn worker (docker-compose.prod.yml,
``-w 1``), so one module-level dict is shared by every request. After a
restart everything except holds is rebuilt from the next polls (seconds); the
capability map is seeded from the last stored messages when logging is on. A
hold is lost on restart: the thermostat then follows its schedule again at the
next switch, which is what it does without a hold.
"""

import time

# OpenTherm IDs the server stores, with what an always-0 value means.
# "temperature": 0 is not a real reading. "modulation": 0 % is a valid lowest
# output, so it only counts as "not reported" when it stays 0 while the flame
# burns. "flags"/"version": a 0 can be real.
OT_KINDS = {
    "ot0": "flags",
    "ot1": "temperature",
    "ot3": "flags",
    "ot17": "modulation",
    "ot18": "pressure",
    "ot19": "flow",
    "ot25": "temperature",
    "ot26": "temperature",
    "ot27": "outside",
    "ot28": "temperature",
    "ot34": "temperature",
    "ot56": "temperature",
    "ot125": "version",
}
DEAD = 0xDEAD

# A boiler that is really connected refreshes its whole OpenTherm table within
# seconds: in 20,000 polls of this house's history (Nov 2026) otime was 6 s at
# the median and 13 s at most. Two minutes means the link is gone.
OTIME_LOST_SECONDS = 120
# The thermostat counts as offline after this long without a poll (it polls
# every ~6 s, so 90 s is 15 missed polls).
OFFLINE_SECONDS = 90
# Polls a capability is judged on before it is called "not reported".
MIN_OBSERVATIONS = 20
# Flame-on polls needed before an always-0 modulation is called "not reported".
MIN_FLAME_POLLS = 30

_STATE = {}


class DeviceLive:
    def __init__(self):
        self.last_seen = None
        self.cv = None
        self.hv = None
        self.oo = None
        self.otime = None
        self.src = None
        self.csv = None
        self.init = False
        self.hlp = {}
        # per OT key: number of polls seen, dead, zero, nonzero
        self.ot = {key: [0, 0, 0, 0] for key in OT_KINDS}
        self.ot0_dead_streak = 0
        self.flame_polls = 0
        self.flame_mod_nonzero = 0
        self.seeded = False
        self.hold = None

    # ── observations ──

    def observe(self, tsreq, now=None):
        self.last_seen = now if now is not None else time.time()
        self.init = "init" in tsreq
        self.cv = _int(tsreq, "cv", self.cv)
        self.hv = _int(tsreq, "hv", self.hv)
        self.oo = _int(tsreq, "oo", self.oo)
        self.otime = _int(tsreq, "otime", self.otime)
        self.src = _int(tsreq, "src", self.src)
        self.csv = _int(tsreq, "csv", self.csv)
        if "hlp" in tsreq:
            self.hlp = parse_hlp(tsreq["hlp"][0])
        if "ot0" in tsreq:
            self.observe_ot({key: tsreq[key][0] for key in OT_KINDS if key in tsreq})

    def observe_ot(self, values):
        """values: OT key -> raw hex string as the thermostat sends it."""
        parsed = {}
        for key, raw in values.items():
            value = _hex(raw)
            if value is None:
                continue
            parsed[key] = value
            counts = self.ot[key]
            counts[0] += 1
            if value == DEAD:
                counts[1] += 1
            elif value == 0:
                counts[2] += 1
            else:
                counts[3] += 1
        flags = parsed.get("ot0")
        if flags is not None:
            self.ot0_dead_streak = self.ot0_dead_streak + 1 if flags == DEAD else 0
        if flags is not None and flags != DEAD and flags & 0x08:
            self.flame_polls += 1
            if parsed.get("ot17") not in (None, 0, DEAD):
                self.flame_mod_nonzero += 1

    # ── derived ──

    def online(self, now=None):
        if self.last_seen is None:
            return None
        now = now if now is not None else time.time()
        return now - self.last_seen < OFFLINE_SECONDS

    def boiler_mode(self, stored_oo):
        """opentherm, lost, onoff or detecting.

        oo is 1 once OpenTherm is validated since boot and stays 1 if the link
        fails later, so a lost link is read from stale OpenTherm data.
        """
        oo = self.oo if self.oo is not None else stored_oo
        if oo is None or oo < 0:
            return "detecting"
        if oo == 0:
            return "onoff"
        if self.otime is not None and self.otime > OTIME_LOST_SECONDS:
            return "lost"
        if self.ot0_dead_streak >= 3:
            return "lost"
        return "opentherm"

    def capabilities(self):
        """Per OT key: "yes", "no" (0xdead), "zero" (never a real value) or "unknown"."""
        result = {}
        for key, kind in OT_KINDS.items():
            seen, dead, zero, nonzero = self.ot[key]
            if seen < MIN_OBSERVATIONS:
                result[key] = "unknown"
            elif dead * 2 > seen:
                result[key] = "no"
            elif nonzero:
                result[key] = "yes"
            elif kind == "modulation":
                result[key] = (
                    "zero" if self.flame_polls >= MIN_FLAME_POLLS else "unknown"
                )
            elif kind in ("temperature", "outside", "pressure", "version"):
                result[key] = "zero"
            elif kind == "flow":
                # 0 whenever no tap runs, so "always 0" says nothing yet
                result[key] = "unknown"
            else:
                result[key] = "yes"
        return result

    def fault(self):
        """Boiler error and control state from hlp, or None without OpenTherm data."""
        if not self.hlp:
            return None
        be = self.hlp.get("BE")
        id5 = self.hlp.get("ID5")
        return {
            "boiler_error": _maybe_int(be),
            "id5": None if id5 in (None, "dead") else id5,
            "control": self.hlp.get("ctl"),
            "boiler_water": _maybe_float(self.hlp.get("Tb")),
        }

    # ── holds ──

    def hold_payload(self, now=None):
        if not self.hold:
            return None
        now = now if now is not None else time.time()
        until = self.hold.get("until")
        if until is not None and until <= now:
            return None
        return {
            "kind": self.hold["kind"],
            "until": until,
            "setpoint": self.hold["setpoint"],
        }


def get(hardware_id):
    state = _STATE.get(hardware_id)
    if state is None:
        state = _STATE[hardware_id] = DeviceLive()
    return state


def reset():
    """Forget everything (tests)."""
    _STATE.clear()


def parse_hlp(text):
    """'Tb=56.0_BE=0_SC=0_ID5=dead_tr=42_ctl=WAIT' -> dict.

    The thermostat separates the fields with spaces; they arrive as "_" or
    "+" or " " depending on how the query string was decoded.
    """
    result = {}
    if not text:
        return result
    for part in text.replace("+", " ").replace("_", " ").split():
        if "=" in part:
            key, _, value = part.partition("=")
            result[key] = value
    return result


def _int(tsreq, key, default):
    try:
        return int(tsreq[key][0])
    except (KeyError, IndexError, TypeError, ValueError):
        return default


def _hex(raw):
    if raw in (None, ""):
        return None
    try:
        return int(str(raw), 16)
    except ValueError:
        return None


def _maybe_int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _maybe_float(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None
