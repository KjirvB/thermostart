# Thermostart v3 app

React app served at `/ui/v3` (Flask: `thermostart/ui/v3.py`, template
`templates/v3/index.html`). Build: `npm run build:v3` (output
`thermostart/static/v3`, git-ignored; the Docker image builds it).

## Files

The logic v3 shares with v2 is in `../src/lib` and belongs to v2: v3 can be
removed by deleting this folder, `vite.v3.config.js`, `ui/v3.py`, `templates/v3`
and their mentions, without touching v2.

| File | What |
|---|---|
| `main.jsx`, `App.jsx` | entry; shell with theme, hash routes, bottom nav, toasts |
| `store.jsx` | `useStore()`: model, actions (all changes), toasts, prefs, `now` |
| `api.js` | REST calls |
| `../src/lib/boiler.js` | decode raw OpenTherm values, flame/heating flags, `burning(model)` |
| `../src/lib/schedule.js` | week blocks, exceptions, next change, painting a range; program names/colours |
| `../src/lib/format.js` | `deg()`, `hhmm()`, dates, durations |
| `../src/lib/i18n.js`, `i18n-nl.js` | `t("English text", vars)`; Dutch dictionary keyed by the English |
| `theme.css` | `ts-*` classes and the dark/Christmas palettes |
| `components/ui.jsx` | Header, Nav, Segmented, Switch, Stepper, Sheet, Confirm, Toasts, Icon, routing |
| `screens/*.jsx` | one file per screen |

## Data (`useStore().model`)

Temperatures are **tenths of a degree** unless noted.

- `room_temperature`, `target_temperature` (the thermostat's active setpoint, `csv`),
  `outside_temperature` (tenths; `outside_source`: `"boiler"`, `"weather"` or null)
- `source`: 1 wall unit, 2 app/Home Assistant, 3 week schedule, 4 agenda exception, 5 paused (`SOURCE` in schedule.js)
- `predefined_temperatures` {home, pause (shown as "Base"), comfort, not_home, anti_freeze (shown as "Frost")}
- `dhw_programs` {key: 0|1} (1 = hot water ready, 0 = saving), `pause_setpoint` (tenths, 5.0–20.0), `pause_dhw` (bool)
- `standard_week`, `exceptions`: see schedule.js
- `ta` (tenths, ±25), `dim` (0–100), `sl` (0 off, 1 errors, 2 on), `sd` (0 temperature, 1 clock), `locale`,
  `host`, `port`, `log_opentherm`, `log_retention_days`, `fw`, `hw`, `hardware_id`
- Boiler: `oo`, raw `ot0`…`ot125`, decoded `parsed_ot0` ({master_status, slave_status} flag dicts,
  e.g. `slave_status["Flame status"]`, `["CH mode"]`, `["DHW mode"]`, `["Fault indication"]`),
  `parsed_ot1` (heating water asked °C), `parsed_ot17` (modulation %), `parsed_ot18` (pressure bar),
  `parsed_ot19` (hot water flow l/min), `parsed_ot25` (water out °C), `parsed_ot26` (hot water °C),
  `parsed_ot27` (outside °C), `parsed_ot28` (water back °C), `parsed_ot34` (heat exchanger °C),
  `parsed_ot56` (hot water setpoint °C), `parsed_ot125` (OpenTherm version). The parsed_* values are null for a real 0:
  decode the raw values with `f88()` and `boilerFlags()` from boiler.js instead.
- `capabilities` {ot0…ot125: "yes" | "no" (not supported, 0xdead) | "zero" (always 0, not meaningful) | "unknown" (not enough polls yet)}
- `location` {id, country, city, timezone}
- `live`: `online` (null = no poll since the server started), `last_seen` (epoch s), `synced` (the last change reached
  the thermostat), `ui_synced`, `cal_synced`, `cal_acked`, `hv` (boiler on/off output; meaningful only when
  `boiler_mode` is `"onoff"`), `boiler_mode` (`"opentherm"`, `"onoff"`, `"detecting"`, `"lost"`),
  `fault` {boiler_error, id5, control, boiler_water} or null, `hold` {kind: "hours"|"forever", until (epoch s|null), setpoint (tenths)} or null

`useStore().now` is the thermostat's wall clock as "fake UTC" ms (read with getUTC*; see schedule.js).

## Not built (needs a database migration or a job)

Energy statistics (daily burner hours and starts), the learned "warm around 17:00" estimate, keep me signed in.
