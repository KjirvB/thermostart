// Decoding the raw OpenTherm values in the model (model.ot0 ... model.ot125).
// Use these instead of v2's parsed_* fields, which are null for a real 0.
// Which values a boiler reports: model.capabilities (see README.md).

export const DEAD = 0xdead;

// f8.8: signed, 1/256 units (OpenTherm temperatures, pressure, flow, %).
export function f88(raw) {
  if (raw === null || raw === undefined || raw === DEAD) return null;
  const v = raw >= 0x8000 ? raw - 0x10000 : raw;
  return v / 256;
}

// ID 0: master status in the high byte, boiler (slave) status in the low byte.
export function boilerFlags(ot0) {
  const v = ot0 === null || ot0 === undefined || ot0 === DEAD ? 0 : ot0;
  const lo = v & 0xff;
  const hi = (v >> 8) & 0xff;
  return {
    fault: !!(lo & 0x01),
    heating: !!(lo & 0x02), // CH mode: the boiler heats the radiators
    hotWater: !!(lo & 0x04), // DHW mode: a tap runs or the tank is being heated
    flame: !!(lo & 0x08),
    cooling: !!(lo & 0x10),
    diagnostic: !!(lo & 0x40),
    heatingEnabled: !!(hi & 0x01), // the thermostat allows heating
    hotWaterEnabled: !!(hi & 0x02),
  };
}

// Is the boiler heating the house right now? OpenTherm: the flame while in
// heating (CH) mode, so a running tap doesn't count; on/off: hv (the
// thermostat's boiler output). null when unknown.
export function burning(model) {
  const mode = model.live?.boiler_mode;
  if (mode === "onoff") return model.live?.hv === null || model.live?.hv === undefined ? null : model.live.hv === 1;
  if (mode === "opentherm") {
    const flags = boilerFlags(model.ot0);
    return flags.flame && flags.heating;
  }
  return null;
}

// A capability: "yes" | "no" | "zero" | "unknown".
export const reports = (model, key) => (model.capabilities || {})[key] === "yes";

// Does the boiler report a fault, by its flag or an error code?
export function hasFault(model) {
  return boilerFlags(model.ot0).fault || (model.live?.fault?.boiler_error ?? 0) > 0;
}
