import calendar
import json
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs

import requests
from flask import Blueprint, Response, jsonify, make_response, request
from flask_socketio import emit

from thermostart import db
from thermostart.config import Config
from thermostart.models import Device, DeviceMessage, Location, ParsedMessage

from . import live, pending
from .utils import (
    Source,
    StatusLed,
    clamp_pause_setpoint,
    decrypt_request,
    encrypt_response,
    firmware_upgrade_needed,
    get_firmware,
    interpret_slave_config,
    interpret_status,
    parse_f8_8,
    parse_message,
)

_LOGGER = logging.getLogger(__name__)
ts = Blueprint("ts", __name__)
TOMORROW_APIKEY = os.getenv("TOMORROW_APIKEY", "")

# Rows the retention cleanup deletes per poll and table. A poll comes every
# ~6 s, so shortening the retention spreads a big delete over many polls
# instead of locking the database for seconds inside one thermostat request.
RETENTION_BATCH = 2000

# A setpoint the firmware accepts (<SVSET> VAL 50..300); anything else makes it
# drop the tag and, after <INIT><SRC>2</SRC>, sit at 5.0 C.
TARGET_MIN, TARGET_MAX = 50, 300
PROGRAM_MIN, PROGRAM_MAX = 50, 300
MAX_WEEK_BLOCKS = 200
MAX_EXCEPTIONS = 100

# What _dhw_mode_for_preset understands (the classic UI sends strings).
DHW_VALUES = (0, 1, "0", "1", "true", "false", "yes", "no", "on", "off", "")


def _arg_is_true(name):
    return request.args.get(name, "").lower() in ("1", "true")


def _tenths_to_celsius(value):
    return value / 10 if value is not None else None


def _source_name(source):
    try:
        return Source(source).name
    except ValueError:
        return str(source)


def _opentherm_payload(device, include_raw):
    status = interpret_status(device.ot0)
    master_status = status["master_status"]
    slave_status = status["slave_status"]
    slave_config = interpret_slave_config(device.ot3)["slave_config"]
    ot = {
        "enabled": device.oo,
        "control_type": "on/off" if slave_config["Control type"] else "modulating",
        "fault_indication": bool(slave_status["Fault indication"]),
        "ch_enabled": bool(master_status["CH enable"]),
        "ch_active": bool(slave_status["CH mode"]),
        "dhw_present": bool(slave_config["DHW present"]),
        "dhw_active": bool(slave_status["DHW mode"]),
        "flame_on": bool(slave_status["Flame status"]),
        "dhw_setpoint_temperature": round(parse_f8_8(device.ot56), 1),
        "boiler_water_temperature": round(parse_f8_8(device.ot25), 1),
        "return_water_temperature": round(parse_f8_8(device.ot28), 1),
        "boiler_pressure": round(parse_f8_8(device.ot18), 2),
    }
    if include_raw:
        ot["raw"] = {
            "ot0": device.ot0,
            "ot1": device.ot1,
            "ot3": device.ot3,
            "ot17": device.ot17,
            "ot18": device.ot18,
            "ot19": device.ot19,
            "ot25": device.ot25,
            "ot26": device.ot26,
            "ot27": device.ot27,
            "ot28": device.ot28,
            "ot34": device.ot34,
            "ot56": device.ot56,
            "ot125": device.ot125,
        }
    return ot


def _boiler_realtime_patch(device):
    """Broadcast shape used by the v2 UI to keep Boiler values live."""
    otparams = [
        "ot0",
        "ot1",
        "ot3",
        "ot17",
        "ot18",
        "ot19",
        "ot25",
        "ot26",
        "ot27",
        "ot28",
        "ot34",
        "ot56",
        "ot125",
    ]
    patch = {"oo": device.oo}
    for param in otparams:
        patch[param] = getattr(device, param)
    patch.update(
        parsed_ot0=interpret_status(device.ot0) if device.ot0 is not None else None,
        parsed_ot1=parse_f8_8(device.ot1) if device.ot1 is not None else None,
        parsed_ot17=parse_f8_8(device.ot17) if device.ot17 is not None else None,
        parsed_ot18=parse_f8_8(device.ot18) if device.ot18 is not None else None,
        parsed_ot19=parse_f8_8(device.ot19) if device.ot19 is not None else None,
        parsed_ot25=parse_f8_8(device.ot25) if device.ot25 is not None else None,
        parsed_ot26=parse_f8_8(device.ot26) if device.ot26 is not None else None,
        parsed_ot27=parse_f8_8(device.ot27) if device.ot27 is not None else None,
        parsed_ot28=parse_f8_8(device.ot28) if device.ot28 is not None else None,
        parsed_ot34=parse_f8_8(device.ot34) if device.ot34 is not None else None,
        parsed_ot56=parse_f8_8(device.ot56) if device.ot56 is not None else None,
        parsed_ot125=parse_f8_8(device.ot125) if device.ot125 is not None else None,
    )
    return patch


def _dhw_mode_for_preset(device, preset):
    dhw_programs = device.dhw_programs or {}
    if not isinstance(dhw_programs, dict):
        return 0

    value = dhw_programs.get(preset, 0)
    if isinstance(value, str):
        value = value.strip().lower()
        if value in ("true", "yes", "on"):
            return 1
        if value in ("false", "no", "off", ""):
            return 0

    try:
        return 1 if int(value) else 0
    except (TypeError, ValueError):
        return 0


def _scheduled_preset(device):
    """Program the schedule has active right now: the agenda first, then the week."""
    now_tz_aware = device.get_now_tz_aware()
    preset = device.get_exception_predefined_label(now_tz_aware)
    if preset == "none":
        preset = device.get_std_week_predefined_label(now_tz_aware)
    return preset


def _scheduled_dhw(device):
    """Hot-water bit (0/1) of the program the schedule has active right now."""
    now_tz_aware = device.get_now_tz_aware()
    preset = device.get_exception_predefined_label(now_tz_aware)
    if preset == "none":
        preset = device.get_std_week_predefined_label(now_tz_aware)
    return _dhw_mode_for_preset(device, preset)


def _setpoint_tag(device):
    """<SVSET> for device.target_temperature (tenths of C).

    hw2-hw5 firmware (30020018, 30030030, 30040030/43, 30050046) treats the
    old form <SVSET>n</SVSET> as a setpoint with hot water forced ON. The new
    form <SVSET><VAL>n</VAL><DHW>0|1</DHW></SVSET> lets the server choose; we
    keep the hot-water setting of the program that is active now. The firmware
    ignores the whole tag unless VAL is 50..300 and DHW is exactly 0 or 1.

    The hw1 firmware (20141018) only knows the old form (it would read the new
    one as 0 and ignore it) and has no hot-water flag on a setpoint.
    """
    if device.hw == 1:
        return f"<SVSET>{device.target_temperature}</SVSET>"
    return (
        f"<SVSET><VAL>{device.target_temperature}</VAL>"
        f"<DHW>{_scheduled_dhw(device)}</DHW></SVSET>"
    )


def _status_led_tag(device):
    """Status LED: 0 off, 1 errors only, 2 on (default).

    Every firmware (hw1-hw5) matches the tag name exactly as "SL"; the "SLS"
    that was sent before was silently ignored. The firmware reads the value
    with atoi, so anything that is not 0..3 (e.g. "None") would turn the LED
    off; send the firmware default instead.
    """
    try:
        sl = int(device.sl)
    except (TypeError, ValueError):
        sl = StatusLed.ENABLED.value
    if not 0 <= sl <= 3:
        sl = StatusLed.ENABLED.value
    return f"<SL>{sl}</SL>"


def _pause_record(device):
    """The <CAL> "b" record: setpoint (3 digits, tenths of C) and hot water (1 digit).

    The firmware writes this to its calendar storage on every <CAL> and uses it
    while paused (src=5). A <CAL> without it resets Pause to 5.0 C. The firmware
    always skips 5 characters after the "b", so the record must be exactly
    "b" + 4 digits.
    """
    return "b{:03d}{:01d}".format(
        clamp_pause_setpoint(device.pause_setpoint), 1 if device.pause_dhw else 0
    )


def _settings_tags(device):
    """Display and sensor settings. LOCALE goes inside <INIT>, so it is not here."""
    return (
        f"<TA>{device.ta}</TA>"
        f"<DIM>{device.dim}</DIM>"
        f"{_status_led_tag(device)}"
        f"<SD>{device.sd}</SD>"
    )


def _program_keys_used(week, exceptions):
    keys = {block.get("temperature") for block in week or []}
    keys |= {block.get("temperature") for block in exceptions or []}
    return keys


def _valid_time(value, sizes):
    return (
        isinstance(value, list)
        and len(value) == len(sizes)
        and all(
            isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi
            for v, (lo, hi) in zip(value, sizes)
        )
    )


def _validate_put(device, data):
    """Return an error message for a PUT that would break the thermostat, else None.

    Without these checks a missing program makes every poll fail with 500, and
    a malformed calendar record makes the firmware erase its calendar.
    """
    if "target_temperature" in data:
        try:
            target = int(round(float(data["target_temperature"]) * 10))
        except (TypeError, ValueError, OverflowError):
            return "invalid target_temperature"
        if not TARGET_MIN <= target <= TARGET_MAX:
            return "target_temperature must be 5.0 to 30.0"

    programs = dict(device.predefined_temperatures or {})
    if "predefined_temperatures" in data:
        new = data["predefined_temperatures"]
        if not isinstance(new, dict) or not new:
            return "invalid predefined_temperatures"
        for key, value in new.items():
            if (
                not isinstance(key, str)
                or isinstance(value, bool)
                or not isinstance(value, int)
                or not PROGRAM_MIN <= value <= PROGRAM_MAX
            ):
                return f"invalid predefined_temperatures[{key}]"
        programs.update(new)

    week = data.get("standard_week", device.standard_week)
    if "standard_week" in data:
        if not isinstance(week, list) or len(week) > MAX_WEEK_BLOCKS:
            return "invalid standard_week"
        for block in week:
            if not isinstance(block, dict) or not _valid_time(
                block.get("start"), [(0, 6), (0, 23), (0, 59)]
            ):
                return "invalid standard_week block"

    exceptions = data.get("exceptions", device.exceptions)
    if "exceptions" in data:
        if not isinstance(exceptions, list) or len(exceptions) > MAX_EXCEPTIONS:
            return "invalid exceptions"
        for block in exceptions:
            if (
                not isinstance(block, dict)
                or not _valid_time(
                    block.get("start"),
                    [(2000, 2100), (0, 11), (1, 31), (0, 23), (0, 59)],
                )
                or not _valid_time(
                    block.get("end"),
                    [(2000, 2100), (0, 11), (1, 31), (0, 24), (0, 59)],
                )
            ):
                return "invalid exception"
            if block["end"] <= block["start"]:
                return "exception ends before it starts"

    if "dhw_programs" in data:
        dhw = data["dhw_programs"]
        if not isinstance(dhw, dict) or any(v not in DHW_VALUES for v in dhw.values()):
            return "invalid dhw_programs"

    missing = _program_keys_used(week, exceptions) - set(programs)
    if missing:
        return "unknown program: " + ", ".join(sorted(str(k) for k in missing))
    return None


def _calendar_payload(device):
    """Week blocks ("s"), exceptions ("x") and exactly one pause record ("b").

    The "b" record goes last; this position was tested live on hw4 firmware
    30040144. The firmware skips the "X" after each exception as unknown input.
    """
    return _schedule_payload(device) + _pause_record(device)


def _schedule_payload(device):
    std_week = ""
    for block in device.standard_week:
        preset = block["temperature"]
        std_week += "s{:01d}{:02d}{:02d}{:03d}{:01d}".format(
            block["start"][0] + 1,
            block["start"][1],
            block["start"][2],
            device.predefined_temperatures[preset],
            _dhw_mode_for_preset(device, preset),
        )

    exc_week = ""
    for block in device.exceptions:
        preset = block["temperature"]
        start = datetime(
            block["start"][0],
            block["start"][1] + 1,
            block["start"][2],
            0,
            0,
            tzinfo=timezone(timedelta(seconds=-time.timezone)),
        )
        end = datetime(
            block["end"][0],
            block["end"][1] + 1,
            block["end"][2],
            0,
            0,
            tzinfo=timezone(timedelta(seconds=-time.timezone)),
        )
        start = start + timedelta(hours=block["start"][3], minutes=block["start"][4])
        end = end + timedelta(hours=block["end"][3], minutes=block["end"][4])
        start = int(start.astimezone(timezone.utc).timestamp())
        end = int(end.astimezone(timezone.utc).timestamp())
        exc_week += "x{:08X}{:08X}{:03d}{:01d}X".format(
            start,
            end,
            device.predefined_temperatures[preset],
            _dhw_mode_for_preset(device, preset),
        )

    return std_week + exc_week


@ts.route("/fw")
@ts.route("/fw/hcu")
def firmware_update():
    arg = str(next(iter(request.args))).split("_")
    hardware_id = arg[1]
    _LOGGER.info(
        "Got firmare request from %s with hardware id %s and request %s..",
        request.remote_addr,
        arg[1],
        arg[2][:20],
    )
    device = Device.query.get(hardware_id)
    if device is None:
        _LOGGER.warn(
            "Device with IP %s and hardware id %s is trying to communicate, but has not been registered.",
            request.remote_addr,
            arg[1],
        )
        return Response(response="no activated device", status=400)
    try:
        tsreq = parse_qs(decrypt_request(arg[2], device.password))
    except Exception:
        _LOGGER.warn(
            "Request from device with IP %s and hardware id %s cannot be decoded.",
            request.remote_addr,
            arg[1],
        )
        return Response(response="incorrect request", status=400)
    if tsreq["p"][0] != device.password:
        return Response(response="password mismatch", status=400)
    hw = int(tsreq["hw"][0])
    _LOGGER.info(
        "Sending patched firmware to %s with hardware id %s, revision %d",
        request.remote_addr,
        arg[1],
        hw,
    )
    data = get_firmware(
        hw, {"hostname": device.host, "port": device.port, "replace_yourowl.com": True}
    )
    data = encrypt_response(data, device.password)
    response = make_response(data)
    response.headers.set("Content-Type", "text/plain")
    return response


@ts.route("/api")
def api():
    arg = str(next(iter(request.args))).split("_")
    hardware_id = arg[1]
    _LOGGER.info(
        "Got api request from %s with hardware id %s and request %s..",
        request.remote_addr,
        arg[1],
        arg[2][:20],
    )
    device = Device.query.get(hardware_id)
    if device is None:
        _LOGGER.warn(
            "Device with IP %s and hardware id %s is trying to communicate, but has not been registered.",
            request.remote_addr,
            arg[1],
        )
        return Response(response="no activated device", status=400)
    try:
        tsreq = parse_qs(decrypt_request(arg[2], device.password))
    except Exception:
        _LOGGER.warn(
            "Request from device with IP %s and hardware id %s cannot be decoded.",
            request.remote_addr,
            arg[1],
        )
        return Response(response="incorrect request", status=400)

    _LOGGER.info("Request %s:%s - %s", request.remote_addr, arg[1], tsreq | {"p": None})
    state = live.get(hardware_id)
    was = _live_signature(device, state)
    state.observe(tsreq)

    if device.log_opentherm:
        try:
            parsed_data = parse_message(
                device_hardware_id=hardware_id, raw_message=tsreq
            )
            db.session.add(ParsedMessage(**parsed_data))
        except Exception as e:
            _LOGGER.warn(
                "Could not write parsed message, falling back to raw storing: %s", e
            )
            db.session.add(DeviceMessage(device_hardware_id=hardware_id, message=tsreq))
        db.session.commit()

    if device.log_retention_days > 0:
        cutoff_date = datetime.now(timezone.utc) - timedelta(
            days=device.log_retention_days
        )
        num_deleted_parsed = _delete_expired(ParsedMessage, hardware_id, cutoff_date)
        num_deleted_raw = _delete_expired(DeviceMessage, hardware_id, cutoff_date)
        db.session.commit()
        _LOGGER.info(
            "%s parsed messages and %s raw messages deleted for device %s older than cutoff date: %s",
            num_deleted_parsed,
            num_deleted_raw,
            hardware_id,
            cutoff_date,
        )

    xml = "<ITHERMOSTAT>"
    if device.cal_synced is False:
        xml += "<CAL>"
        cal_version = device.cal_version + 1
        xml += "v{:04X}".format(cal_version & 0xFFFF)
        xml += _calendar_payload(device)
        xml += "</CAL>"
        device.cal_version = cal_version
        device.cal_synced = True
        db.session.commit()

    if int(tsreq["pv"][0]) != device.room_temperature:
        device.room_temperature = tsreq["pv"][0]
        db.session.commit()
        emit(
            "room_temperature",
            {"room_temperature": int(tsreq["pv"][0])},
            namespace="/",
            to=hardware_id,
        )

    if kp := tsreq.get("kp"):
        kp = float(kp[0])
        if kp != device.kp:
            device.kp = kp
            db.session.commit()
    if ti := tsreq.get("ti"):
        ti = float(ti[0])
        if ti != device.ti:
            device.ti = ti
            db.session.commit()
    if td := tsreq.get("td"):
        td = float(td[0])
        if td != device.td:
            device.td = td
            db.session.commit()
    boiler_changed = False

    if oo := tsreq.get("oo"):
        oo = int(oo[0])
        if oo != device.oo:
            device.oo = oo
            db.session.commit()
            boiler_changed = True

    otparams = [
        "ot0",
        "ot1",
        "ot3",
        "ot17",
        "ot18",
        "ot19",
        "ot25",
        "ot26",
        "ot27",
        "ot28",
        "ot34",
        "ot56",
        "ot125",
    ]
    otchanged = False
    for param in otparams:
        if param in tsreq:
            otvalue = int(tsreq[param][0], 16)
            if otvalue != 0xDEAD and otvalue != getattr(device, param):
                setattr(device, param, otvalue)
                otchanged = True
    if otchanged:
        db.session.commit()
        boiler_changed = True

    if boiler_changed:
        emit(
            "broadcast-thermostat",
            _boiler_realtime_patch(device),
            namespace="/",
            to=hardware_id,
        )

    hw = int(tsreq["hw"][0])
    if hw != device.hw:
        device.hw = hw
        db.session.commit()

    fw = int(tsreq["fw"][0][1:]) if hw == 5 else int(tsreq["fw"][0])
    if fw != device.fw:
        device.fw = fw
        db.session.commit()

    # if firmware_upgrade_needed(hw, fw):
    #     xml += "<FW>1</FW>"

    if int(tsreq["pv"][0]) != device.room_temperature:
        device.room_temperature = tsreq["pv"][0]
        db.session.commit()
        emit(
            "room_temperature",
            {"room_temperature": int(tsreq["pv"][0])},
            namespace="/",
            to=hardware_id,
        )

    outside_temperature = None
    if TOMORROW_APIKEY and (
        not device.outside_temperature_timestamp
        or datetime.fromtimestamp(device.outside_temperature_timestamp)
        + timedelta(seconds=3600)
        < datetime.utcnow()
    ):
        location = Location.query.filter_by(id=device.location_id).one()
        outside_temperature = _fetch_outside_temperature(location)
        if outside_temperature is None:
            # Try again in 10 minutes instead of on every poll.
            device.outside_temperature_timestamp = (
                calendar.timegm(time.gmtime()) - 3600 + 600
            )
            db.session.commit()
    if outside_temperature is not None:
        xml += f"<BVSET>{outside_temperature}</BVSET>"
        emit(
            "outside_temperature",
            {
                "location": location.city,
                "outside_temperature": outside_temperature,
                "outside_temperature_icon": None,
            },
            namespace="/",
            to=hardware_id,
        )
        device.outside_temperature = outside_temperature
        device.outside_temperature_timestamp = calendar.timegm(time.gmtime())
        db.session.commit()

    # A command in this reply is processed after the thermostat built this
    # request, so what it reports now is from before the command.
    command_sent = "init" in tsreq or device.ui_synced is False
    if "init" in tsreq:
        pause = int(device.source == Source.PAUSE.value)
        xml += f"<PAUSE>{pause}</PAUSE>"
        xml += (
            f"<INIT><SRC>{device.source}</SRC><LOCALE>{device.locale}</LOCALE></INIT>"
        )
        xml += _setpoint_tag(device)
        xml += f"<BVSET>{device.outside_temperature}</BVSET>"
        xml += f"<TA>{device.ta}</TA>"
        xml += f"<DIM>{device.dim}</DIM>"
        xml += _status_led_tag(device)
        xml += f"<SD>{device.sd}</SD>"
        xml += (
            f"<PID><KP>{device.kp}</KP><TI>{device.ti}</TI><TD>{device.td}</TD></PID>"
        )
    elif device.ui_synced is False:
        # A settings change saved while a setpoint or pause was still on its way
        # (pending.settings_pending) is sent in the same reply, so neither is lost.
        with_settings = pending.settings_pending(hardware_id)
        locale = f"<LOCALE>{device.locale}</LOCALE>" if with_settings else ""
        if device.ui_source in ("pause_button", "api_pause_button"):
            pause = int(device.source == Source.PAUSE.value)
            xml += f"<PAUSE>{pause}</PAUSE>"
            xml += f"<INIT><SRC>{device.source}</SRC>{locale}</INIT>"
            if with_settings:
                xml += _settings_tags(device)
        elif device.ui_source in (
            "direct_temperature_setter_up",
            "direct_temperature_setter_down",
            "api_temperature_setter",
        ):
            xml += "<PAUSE>0</PAUSE>"
            xml += f"<INIT><SRC>{device.source}</SRC>{locale}</INIT>"
            xml += _setpoint_tag(device)
            if with_settings:
                xml += _settings_tags(device)
        else:
            xml += f"<TA>{device.ta}</TA>"
            xml += f"<DIM>{device.dim}</DIM>"
            xml += f"<INIT><LOCALE>{device.locale}</LOCALE></INIT>"
            xml += _status_led_tag(device)
            xml += f"<SD>{device.sd}</SD>"
        pending.clear_settings(hardware_id)
        device.ui_synced = True
        db.session.commit()
    elif "src" in tsreq:
        tssrc = int(tsreq["src"][0])
        if (
            tssrc == Source.MANUAL.value
            and "csv" in tsreq
            and int(tsreq["csv"][0]) != device.target_temperature
        ):
            device.source = Source.MANUAL.value
            device.target_temperature = int(tsreq["csv"][0])
            db.session.commit()
            emit(
                "target_temperature",
                {"target_temperature": int(tsreq["csv"][0])},
                namespace="/",
                to=hardware_id,
            )
            emit("source", {"source": tssrc}, namespace="/", to=hardware_id)
        elif tssrc == Source.CRASH.value:
            device.source = Source.STD_WEEK.value
            db.session.commit()
            xml += "<PAUSE>0</PAUSE>"
            xml += f"<INIT><SRC>{Source.STD_WEEK.value}</SRC></INIT>"
            emit(
                "source",
                {"source": Source.STD_WEEK.value},
                namespace="/",
                to=hardware_id,
            )
        elif tssrc != device.source:
            device.source = tssrc
            db.session.commit()
            emit("source", {"source": tssrc}, namespace="/", to=hardware_id)

        if int(tsreq["csv"][0]) != device.target_temperature:
            device.target_temperature = int(tsreq["csv"][0])
            db.session.commit()
            emit(
                "target_temperature",
                {"target_temperature": int(tsreq["csv"][0])},
                namespace="/",
                to=hardware_id,
            )

    if not command_sent:
        _keep_hold(device, state, tsreq)

    if _live_signature(device, state) != was:
        emit("live", live_payload(device, state), namespace="/", to=hardware_id)

    updatetime = "ts" not in tsreq or abs(int(tsreq["ts"][0]) - int(time.time())) > 60
    if updatetime:
        xml += f"<TS>{int(time.time())}</TS>"

    xml += f"<TZ>{int(device.utc_offset_in_seconds() / 60)}</TZ>"
    xml += "</ITHERMOSTAT>"
    _LOGGER.info("Response %s:%s - %s", request.remote_addr, arg[1], xml)
    data = encrypt_response(xml, device.password)
    return Response(response=data, status=200, mimetype="application/octet-stream")


@ts.route("/thermostat/<device_id>", methods=["GET", "PUT"])
def thermostat(device_id):
    device = Device.query.get(device_id)
    if device is None:
        return Response(response="no activated device", status=400)

    if request.method == "GET":
        current_source = device.source
        target_temperature = _tenths_to_celsius(device.target_temperature)
        now_tz_aware = device.get_now_tz_aware()
        schedule_preset = device.get_exception_predefined_label(now_tz_aware)

        if schedule_preset != "none":
            current_source = Source.EXCEPTION.value
            target_temperature = _tenths_to_celsius(
                device.predefined_temperatures.get(
                    schedule_preset, device.target_temperature
                )
            )
        elif current_source == Source.EXCEPTION.value:
            current_source = Source.STD_WEEK.value

        if current_source == Source.STD_WEEK.value:
            schedule_preset = device.get_std_week_predefined_label(now_tz_aware)
            target_temperature = _tenths_to_celsius(
                device.predefined_temperatures.get(
                    schedule_preset, device.target_temperature
                )
            )

        data = {
            "name": device.hardware_id,
            "room_temperature": _tenths_to_celsius(device.room_temperature),
            "target_temperature": target_temperature,
            "outside_temperature": _tenths_to_celsius(device.outside_temperature),
            "source_name": _source_name(current_source),
            "schedule_preset": schedule_preset,
            "ui_source": device.ui_source,
            "firmware": device.fw,
            "pause_setpoint": _tenths_to_celsius(
                clamp_pause_setpoint(device.pause_setpoint)
            ),
            "pause_dhw": bool(device.pause_dhw),
            "ts_server_version": Config.TS_SERVER_VERSION,
            "ot": _opentherm_payload(
                device, include_raw=not _arg_is_true("excludeOpenThermRaw")
            ),
        }

        if not _arg_is_true("excludeSchedules"):
            data["predefined_temperatures"] = device.predefined_temperatures
            data["standard_week"] = device.standard_week
            data["exceptions"] = device.exceptions

        return jsonify(data)

    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return Response(response="expected a JSON object", status=400)
    error = _validate_put(device, data)
    if error:
        return Response(response=error, status=400)
    changed = False
    cal_changed = False

    # Validate the Pause settings before changing anything else.
    pause_setpoint = device.pause_setpoint
    pause_dhw = bool(device.pause_dhw)
    if "pause_setpoint" in data:
        try:
            pause_setpoint = clamp_pause_setpoint(float(data["pause_setpoint"]) * 10)
        except (TypeError, ValueError, OverflowError):
            return Response(response="invalid pause_setpoint", status=400)
    if "pause_dhw" in data:
        if data["pause_dhw"] not in (True, False, 0, 1):
            return Response(response="invalid pause_dhw", status=400)
        pause_dhw = bool(data["pause_dhw"])
    # Only push a new calendar when the value really changes: every <CAL>
    # makes the thermostat erase and rewrite its calendar storage.
    pause_changed = (pause_setpoint, pause_dhw) != (
        device.pause_setpoint,
        bool(device.pause_dhw),
    )

    if "target_temperature" in data:
        device.target_temperature = int(round(float(data["target_temperature"]) * 10))
        device.ui_source = "api_temperature_setter"
        device.source = Source.SERVER.value
        changed = True
    if "exceptions" in data:
        device.exceptions = data["exceptions"]
        changed = True
        cal_changed = True
    if "standard_week" in data:
        device.standard_week = data["standard_week"]
        changed = True
        cal_changed = True
    if "predefined_temperatures" in data:
        # Merge: a client that sends only the programs it changed must not
        # drop the others (a program the week uses breaks every poll).
        programs = dict(device.predefined_temperatures or {})
        programs.update(data["predefined_temperatures"])
        device.predefined_temperatures = programs
        changed = True
        cal_changed = True
    if "dhw_programs" in data:
        device.dhw_programs = data["dhw_programs"]
        changed = True
        cal_changed = True
    if "outside_temperature" in data:
        device.outside_temperature = int(round(float(data["outside_temperature"]) * 10))
        changed = True

    if pause_changed:
        device.pause_setpoint = pause_setpoint
        device.pause_dhw = pause_dhw
        # Only the calendar carries the Pause setting. Leave ui_synced alone:
        # a UI resync can re-send an old <PAUSE>0</PAUSE> or <SVSET> and so
        # take the thermostat out of Pause.
        device.cal_synced = False

    if "target_temperature" in data:
        hold = live.get(device_id).hold
        if hold:
            hold["setpoint"] = device.target_temperature

    if changed or pause_changed:
        # Only a new setpoint is a UI command. Schedule, program and hot-water
        # changes reach the thermostat in <CAL>; marking the UI unsynced for
        # them made the next poll replay the last command (a stale setpoint,
        # or the end of a pause).
        if "target_temperature" in data:
            device.ui_synced = False
        if cal_changed:
            device.cal_synced = False
        db.session.commit()
        broadcast = {}
        if pause_changed:
            broadcast["pause_setpoint"] = device.pause_setpoint
            broadcast["pause_dhw"] = bool(device.pause_dhw)
        if "target_temperature" in data:
            broadcast["target_temperature"] = device.target_temperature
            broadcast["source"] = device.source
        if "standard_week" in data:
            broadcast["standard_week"] = device.standard_week
        if "exceptions" in data:
            broadcast["exceptions"] = device.exceptions
        if broadcast:
            emit("broadcast-thermostat", broadcast, namespace="/", to=device_id)
        return Response(response="OK", status=200)

    return Response(response="Nothing to update", status=200)


@ts.route("/thermostat/<device_id>/pause", methods=["POST"])
def thermostat_pause(device_id):
    device = Device.query.get(device_id)
    if device is None:
        return Response(response="no activated device", status=400)

    live.get(device_id).hold = None
    device.ui_source = "api_pause_button"
    device.source = Source.PAUSE.value
    # Show the Pause temperature at once; the thermostat confirms it (csv) at
    # its next poll. Only the display: this reply sends no setpoint.
    device.target_temperature = clamp_pause_setpoint(device.pause_setpoint)
    device.ui_synced = False
    db.session.commit()
    emit(
        "broadcast-thermostat",
        {"source": device.source, "target_temperature": device.target_temperature},
        namespace="/",
        to=device_id,
    )
    return Response(response="OK", status=200)


@ts.route("/thermostat/<device_id>/unpause", methods=["POST"])
def thermostat_unpause(device_id):
    device = Device.query.get(device_id)
    if device is None:
        return Response(response="no activated device", status=400)

    live.get(device_id).hold = None
    device.ui_source = "api_pause_button"
    device.source = Source.STD_WEEK.value
    # Show the scheduled temperature at once (the agenda first, as the
    # thermostat does); it confirms it (csv) at its next poll.
    scheduled = _scheduled_preset(device)
    if scheduled in (device.predefined_temperatures or {}):
        device.target_temperature = device.predefined_temperatures[scheduled]
    device.ui_synced = False
    db.session.commit()
    emit(
        "broadcast-thermostat",
        {"source": device.source, "target_temperature": device.target_temperature},
        namespace="/",
        to=device_id,
    )
    return Response(response="OK", status=200)


def _delete_expired(model, hardware_id, cutoff_date):
    """Delete at most RETENTION_BATCH expired rows of one message table."""
    ids = (
        db.session.query(model.id)
        .filter(model.device_hardware_id == hardware_id)
        .filter(model.timestamp < cutoff_date)
        # timestamp, not id: the (device, timestamp) index then serves the
        # order; ordering by id sorts every expired row first (343 ms vs 1 ms
        # per batch on a copy of this house's database).
        .order_by(model.timestamp)
        .limit(RETENTION_BATCH)
        .all()
    )
    if not ids:
        return 0
    return (
        db.session.query(model)
        .filter(model.id.in_([row[0] for row in ids]))
        .delete(synchronize_session=False)
    )


def _fetch_outside_temperature(location):
    """Outside temperature in tenths from tomorrow.io, or None if that fails.

    A failed call used to raise inside /api, so every poll answered 500 and a
    <CAL> already marked as sent in that request never reached the thermostat.
    """
    if location is None:
        return None
    try:
        response = requests.request(
            "GET",
            "https://api.tomorrow.io/v4/weather/realtime",
            params={
                "location": f"{location.latitude}, {location.longitude}",
                "apikey": TOMORROW_APIKEY,
            },
            timeout=10,
        )
        data = json.loads(response.text)
        return int(data["data"]["values"]["temperature"] * 10)
    except Exception as e:  # network, quota, bad key, changed format
        _LOGGER.warning("Outside temperature not updated: %s", e)
        return None


def _keep_hold(device, state, tsreq, now=None):
    """Keep a hold set from the app going, or end it.

    The thermostat ends a server setpoint at its next schedule switch (src 3)
    or when an agenda exception starts (src 4). While a hold runs, the server
    sends the setpoint again on the next poll; when it ends, it sends "back to
    schedule". A change on the wall unit (src 1) or Pause (src 5) ends it.
    """
    hold = state.hold
    if not hold or "init" in tsreq or "src" not in tsreq:
        return
    now = now if now is not None else time.time()
    src = int(tsreq["src"][0])
    if device.ui_synced is False:
        return  # a command is on its way; judge the next poll
    if hold.get("until") is not None and hold["until"] <= now:
        state.hold = None
        if src == Source.SERVER.value:
            device.ui_source = "api_pause_button"
            device.source = Source.STD_WEEK.value
            device.ui_synced = False
            db.session.commit()
        return
    if src in (Source.MANUAL.value, Source.PAUSE.value):
        state.hold = None
        return
    if src in (Source.STD_WEEK.value, Source.EXCEPTION.value):
        device.target_temperature = hold["setpoint"]
        device.source = Source.SERVER.value
        device.ui_source = "api_temperature_setter"
        device.ui_synced = False
        db.session.commit()
        emit(
            "broadcast-thermostat",
            {"target_temperature": device.target_temperature, "source": device.source},
            namespace="/",
            to=device.hardware_id,
        )


def _live_signature(device, state):
    """What the "live" event carries, minus the time: emit only on a change."""
    payload = live_payload(device, state)
    payload.pop("last_seen", None)
    payload.pop("now", None)
    return json.dumps(payload, sort_keys=True, default=str)


def live_payload(device, state=None):
    """Presence, sync and boiler state for the app (no database column behind it)."""
    state = state or live.get(device.hardware_id)
    cal_acked = (
        None if state.cv is None else state.cv == ((device.cal_version or 0) & 0xFFFF)
    )
    return {
        "last_seen": state.last_seen,
        "now": time.time(),
        "online": state.online(),
        "ui_synced": bool(device.ui_synced),
        "cal_synced": bool(device.cal_synced),
        "cal_acked": cal_acked,
        "synced": bool(device.ui_synced)
        and bool(device.cal_synced)
        and cal_acked is not False,
        "hv": state.hv,
        "boiler_mode": state.boiler_mode(device.oo),
        "otime": state.otime,
        "fault": state.fault(),
        "hold": state.hold_payload(),
    }
