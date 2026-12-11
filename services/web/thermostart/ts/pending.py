"""Settings saved while a setpoint or pause was still on its way to the thermostat.

The device has one ui_source slot for the next UI resync. When a settings
change arrives while that slot holds a command, the command stays and the
settings are marked here, so the next reply carries both. Kept in memory: the
server runs one gunicorn worker, and after a restart the thermostat gets its
settings again in the <INIT> reply.
"""

# ui_source values that are a command (a setpoint or pause), not a settings resync.
COMMAND_SOURCES = (
    "pause_button",
    "api_pause_button",
    "direct_temperature_setter_up",
    "direct_temperature_setter_down",
    "api_temperature_setter",
)
# Settings the thermostat gets in a UI resync; the others stay on the server.
DEVICE_SETTINGS = ("ta", "dim", "sl", "sd", "locale")

_settings = set()


def mark_settings(hardware_id):
    _settings.add(hardware_id)


def settings_pending(hardware_id):
    return hardware_id in _settings


def clear_settings(hardware_id):
    _settings.discard(hardware_id)


def reset():
    _settings.clear()
