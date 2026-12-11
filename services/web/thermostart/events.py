from flask_login import current_user
from flask_socketio import SocketIO, join_room, leave_room

socketio = SocketIO(cors_allowed_origins="*", logger=True)

CALENDAR_FIELDS = (
    "exceptions",
    "predefined_temperatures",
    "standard_week",
    "dhw_programs",
)


@socketio.on("store-thermostat", namespace="/")
def on_store_thermostat(req):
    """Save from the classic UI, which always sends the whole model.

    Only what changed is sent to the thermostat: a new calendar when the
    schedule changed, a command when the setpoint or mode changed, and the
    display settings when one of those changed. The classic model keeps
    ui_synced=False after a command, so passing its flags through made a later
    schedule edit replay that command (e.g. end a manual setpoint).
    """
    from thermostart import db
    from thermostart.models import Device
    from thermostart.ts import pending

    device = Device.query.get(current_user.get_id())
    if device is None or not isinstance(req, dict):
        return

    cal_changed = any(
        field in req and req[field] != getattr(device, field)
        for field in CALENDAR_FIELDS
    )
    settings_changed = any(
        field in req and req[field] != getattr(device, field)
        for field in pending.DEVICE_SETTINGS
    )
    command = req.get("ui_synced") is False and req.get("ui_source") in (
        pending.COMMAND_SOURCES
    )
    command = command and (
        req.get("source") != device.source
        or req.get("target_temperature") != device.target_temperature
    )

    for field in CALENDAR_FIELDS + ("predefined_labels",) + pending.DEVICE_SETTINGS:
        if field in req:
            setattr(device, field, req[field])
    device.host = req.get("host", device.host)
    device.port = req.get("port", device.port)
    device.log_opentherm = req.get("log_opentherm", device.log_opentherm)
    device.log_retention_days = req.get("log_retention_days", device.log_retention_days)

    if command:
        device.source = req["source"]
        device.target_temperature = req["target_temperature"]
        device.ui_source = req["ui_source"]
        device.ui_synced = False
        if settings_changed:
            pending.mark_settings(device.hardware_id)
    elif settings_changed:
        if device.ui_synced is False and device.ui_source in pending.COMMAND_SOURCES:
            # A command is still on its way: keep it, send the settings with it.
            pending.mark_settings(device.hardware_id)
        else:
            source = req.get("ui_source")
            if not source or source in pending.COMMAND_SOURCES:
                source = "classic-settings"
            device.ui_source = source
            device.ui_synced = False
    if cal_changed:
        device.cal_synced = False
    db.session.commit()


@socketio.on("connect")
def on_join():
    join_room(current_user.get_id())


@socketio.on("disconnect")
def on_leave():
    leave_room(current_user.get_id())
