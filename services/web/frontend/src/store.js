// Single source of truth for the v2 UI.
// - On mount: read window.__INITIAL_STATE__ if present (server-injected); else fetch /thermostatmodel
// - Subscribes to Socket.IO events (room/outside/target/source) for live updates
// - Exposes mutators that PUT to backend and optimistically update local state.

import { useEffect, useReducer, useRef } from "react";
import { onSocketEvents } from "./socket.js";
import {
  fetchModel,
  putThermostat,
  pauseDevice,
  unpauseDevice,
  putSettings,
} from "./api.js";
import { BOOTSTRAP } from "./bootstrap.js";
import { nowDayIdx, nowSlot, slotToHHMM } from "./constants.js";

// Source enum mirrors thermostart.ts.utils.Source (ts/utils.py).
export const SRC_CRASH = 0;
export const SRC_MANUAL = 1;
export const SRC_SERVER = 2;
export const SRC_STD_WEEK = 3;
export const SRC_EXCEPTION = 4;
export const SRC_PAUSE = 5;
// Range the server accepts for the Pause setpoint (tenths of °C); 5.0 is the firmware default.
export const PAUSE_SETPOINT_MIN = 50;
export const PAUSE_SETPOINT_MAX = 200;

// ── conversion: standard_week (transitions) ⇄ week (per-day blocks of 15-min slots)

function slotFromHM(h, m) {
  return Math.max(0, Math.min(96, Math.round((h * 60 + m) / 15)));
}

function hmFromSlot(slot) {
  const total = slot * 15;
  return [Math.floor(total / 60), total % 60];
}

// The thermostat's week is one loop: a program runs until the next transition,
// across midnight and from Sunday into Monday (models.py:get_std_week_predefined_label).
// So a day starts with the program the previous day ended with, not with "pause".
export function transitionsToWeek(transitions) {
  const week = [[], [], [], [], [], [], []];
  const all = (transitions || [])
    .filter((t) => Array.isArray(t.start) && t.start[0] >= 0 && t.start[0] < 7)
    .map((t) => ({ day: t.start[0], slot: slotFromHM(t.start[1], t.start[2]), pgm: t.temperature }))
    .sort((a, b) => a.day - b.day || a.slot - b.slot);
  // Before the first transition of the week, the last one is still running.
  let carry = all.length ? all[all.length - 1].pgm : "pause";
  for (let d = 0; d < 7; d++) {
    let prevSlot = 0;
    let prevPgm = carry;
    for (const t of all.filter((x) => x.day === d)) {
      if (t.slot > prevSlot) week[d].push({ start: prevSlot, end: t.slot, pgm: prevPgm });
      prevSlot = Math.max(prevSlot, t.slot);
      prevPgm = t.pgm;
    }
    if (prevSlot < 96) week[d].push({ start: prevSlot, end: 96, pgm: prevPgm });
    carry = prevPgm;
  }
  return week;
}

export function weekToTransitions(week) {
  const days = [];
  for (let d = 0; d < 7; d++) days.push((week[d] || []).slice().sort((a, b) => a.start - b.start));
  // What runs into Monday 00:00: the end of the last day that has blocks.
  let running = "pause";
  for (let d = 6; d >= 0; d--) {
    if (days[d].length) { running = days[d][days[d].length - 1].pgm; break; }
  }
  const out = [];
  for (let d = 0; d < 7; d++) {
    for (const b of days[d]) {
      // Only a change needs a transition. A day that starts with another program
      // than the previous day ended with gets one at 00:00, or the thermostat
      // carries the previous program on into the night.
      if (b.pgm === running) continue;
      const [h, m] = hmFromSlot(b.start);
      out.push({ start: [d, h, m], temperature: b.pgm });
      running = b.pgm;
    }
  }
  // One program all week: an empty list would mean "pause" on the server.
  if (!out.length && running !== "pause") out.push({ start: [0, 0, 0], temperature: running });
  return out;
}

// ── exception helpers (shared between Overview, DayClock overlay, and Exceptions page)

// JS Date handles hour=24 as 00:00 of the next day, matching backend's end[3]==24 convention.
export function excArrToDate(arr) {
  if (!Array.isArray(arr)) return null;
  const [Y, M0, D, h, m] = arr;
  return new Date(Y, M0, D, h, m);
}

export function findActiveException(exceptions, now) {
  if (!Array.isArray(exceptions)) return null;
  for (const exc of exceptions) {
    const s = excArrToDate(exc.start);
    const e = excArrToDate(exc.end);
    if (s && e && s <= now && now < e) return exc;
  }
  return null;
}

// Returns segments of `exceptions` that overlap today, clipped to [00:00, 24:00).
// Slots are 15-min indices in [0, 96]. isActive = segment covers `now`.
export function getTodayExceptionSegments(exceptions, now) {
  if (!Array.isArray(exceptions)) return [];
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0);
  const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0);
  const out = [];
  for (const exc of exceptions) {
    const s = excArrToDate(exc.start);
    const e = excArrToDate(exc.end);
    if (!s || !e) continue;
    if (e <= dayStart || s >= dayEnd) continue;
    const cs = s < dayStart ? dayStart : s;
    const ce = e > dayEnd ? dayEnd : e;
    const startSlot = Math.floor((cs - dayStart) / (15 * 60 * 1000));
    let endSlot = Math.ceil((ce - dayStart) / (15 * 60 * 1000));
    if (endSlot > 96) endSlot = 96;
    if (startSlot >= endSlot) continue;
    out.push({
      startSlot,
      endSlot,
      pgm: exc.temperature,
      isActive: s <= now && now < e,
      exception: exc,
    });
  }
  return out;
}

// Format the end time of an active exception as "HH:MM", returning "24:00" when the
// exception runs past today's midnight.
function formatExceptionUntil(exception, now) {
  const e = excArrToDate(exception.end);
  if (!e) return null;
  const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0);
  if (e >= dayEnd) return "24:00";
  return `${String(e.getHours()).padStart(2, "0")}:${String(e.getMinutes()).padStart(2, "0")}`;
}

// Resolves the displayed mode given firmware priority: PAUSE > MANUAL/SERVER > active EXCEPTION > STD_WEEK.
// MANUAL/PAUSE include the exception as shadow info when one is also active (firmware-confirmed: manual wins).
export function getCurrentMode(state, now) {
  const source = state.source;
  const exception = findActiveException(state.exceptions, now);
  const untilHHMM = exception ? formatExceptionUntil(exception, now) : null;

  if (source === SRC_PAUSE) {
    return { kind: "pause", exception, untilHHMM };
  }
  if (source === SRC_MANUAL || source === SRC_SERVER) {
    return { kind: "manual", targetC: state.targetC, exception, untilHHMM };
  }
  if (exception) {
    const todayBlocks = state.week[nowDayIdx()] || [];
    const sl = nowSlot();
    const back = todayBlocks.find((b) => sl >= b.start && sl < b.end);
    return {
      kind: "exception",
      exception,
      pgm: exception.temperature,
      untilHHMM,
      scheduleBackdrop: back ? back.pgm : null,
    };
  }
  const todayBlocks = state.week[nowDayIdx()] || [];
  const sl = nowSlot();
  const active = todayBlocks.find((b) => sl >= b.start && sl < b.end);
  const next = todayBlocks.find((b) => b.start > sl);
  return {
    kind: "schedule",
    pgm: active ? active.pgm : "home",
    nextStartHHMM: next ? slotToHHMM(next.start) : null,
  };
}

// Computes the targetC implied by a source change, when the broadcast did not carry an explicit
// target_temperature. STD_WEEK → current schedule block's preset.
// Returns null when the caller should keep whatever targetC already is (e.g. MANUAL/SERVER/PAUSE).
// PAUSE is not derived from the "pause" program: the firmware holds the Pause setpoint from
// Settings (sent in the calendar) and reports it as csv, which the server stores and emits as
// target_temperature.
function computePresetTargetC(state, source) {
  const preds = state.predefinedTemperatures || {};
  if (source === SRC_STD_WEEK) {
    const todayBlocks = state.week[nowDayIdx()] || [];
    const sl = nowSlot();
    const active = todayBlocks.find((b) => sl >= b.start && sl < b.end);
    const t = active ? preds[active.pgm] : null;
    return t != null ? t / 10 : null;
  }
  return null;
}

// ── reducer

const initialState = {
  loaded: false,
  // Live readings (°C)
  targetC: 21.0,
  roomC: 20.0,
  outsideC: 0.0,
  // Mode
  source: SRC_STD_WEEK,
  // Domain data
  week: transitionsToWeek([]),
  exceptions: [],
  predefinedTemperatures: {},
  predefinedLabels: {},
  // Settings
  ta: 0,
  dim: 100,
  sl: 2,
  sd: 0,
  locale: "en-GB",
  host: "",
  port: 0,
  fw: 0,
  hw: 0,
  oo: 0,
  log_opentherm: false,
  log_retention_days: 0,
  // Held while paused (src=5): setpoint in tenths of °C, and hot water on/off
  pauseSetpoint: 50,
  pauseDhw: false,
  // OpenTherm raw fields (whatever /thermostatmodel returns)
  ot: {},
  dhwPrograms: {},
  // Bumped on every socket reconnect so components owning their own server-fetched data
  // (e.g. history graph) can include this in useEffect deps to refresh after a gap.
  reconnectEpoch: 0,
  // Time of the last failed save (shown as a short message), or 0.
  saveError: 0,
};

function reducer(state, action) {
  switch (action.type) {
    case "hydrate": {
      const m = action.model;
      const ot = {};
      for (const [k, v] of Object.entries(m)) {
        if (k.startsWith("ot") || k.startsWith("parsed_ot")) ot[k] = v;
      }
      const next = {
        ...state,
        loaded: true,
        targetC: (m.target_temperature ?? 0) / 10,
        roomC: (m.room_temperature ?? 0) / 10,
        outsideC: (m.outside_temperature ?? 0) / 10,
        source: m.source ?? SRC_STD_WEEK,
        week: transitionsToWeek(m.standard_week || []),
        exceptions: m.exceptions || [],
        predefinedTemperatures: m.predefined_temperatures || {},
        predefinedLabels: m.predefined_labels || {},
        ta: m.ta ?? 0,
        dim: m.dim ?? 100,
        sl: m.sl ?? 2,
        sd: m.sd ?? 0,
        locale: m.locale ?? "en-GB",
        host: m.host ?? "",
        port: m.port ?? 0,
        fw: m.fw ?? 0,
        hw: m.hw ?? 0,
        oo: m.oo ?? 0,
        log_opentherm: m.log_opentherm ?? false,
        log_retention_days: m.log_retention_days ?? 0,
        pauseSetpoint: m.pause_setpoint ?? 50,
        pauseDhw: !!m.pause_dhw,
        ot,
        dhwPrograms: m.dhw_programs || {},
      };
      const resolvedC = computePresetTargetC(next, next.source);
      if (resolvedC != null) next.targetC = resolvedC;
      return next;
    }
    case "patch":
      return { ...state, ...action.patch };
    case "bumpReconnect":
      return { ...state, reconnectEpoch: state.reconnectEpoch + 1 };
    case "setWeek":
      return { ...state, week: action.week };
    case "addException":
      return { ...state, exceptions: [...state.exceptions, action.exc] };
    case "removeException":
      return { ...state, exceptions: state.exceptions.filter((e) => e.id !== action.id) };
    case "updateException":
      return {
        ...state,
        exceptions: state.exceptions.map((e) => (e.id === action.exc.id ? action.exc : e)),
      };
    default:
      return state;
  }
}

// ── public hook

export function useStore() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const predTempTimer = useRef(null);
  const pauseTimer = useRef(null);

  // Initial hydrate (bootstrap or fetch)
  useEffect(() => {
    if (BOOTSTRAP) {
      dispatch({ type: "hydrate", model: BOOTSTRAP });
    } else {
      fetchModel()
        .then((m) => dispatch({ type: "hydrate", model: m }))
        .catch((err) => console.error("model fetch failed", err));
    }
  }, []);

  // Live updates from Socket.IO
  useEffect(() => {
    let wasDisconnected = false;
    const off = onSocketEvents({
      connect: () => {
        if (wasDisconnected) {
          wasDisconnected = false;
          fetchModel()
            .then((m) => dispatch({ type: "hydrate", model: m }))
            .catch((err) => console.error("model refetch on reconnect failed", err));
          dispatch({ type: "bumpReconnect" });
        }
      },
      disconnect: () => {
        wasDisconnected = true;
      },
      room_temperature: (d) => dispatch({ type: "patch", patch: { roomC: (d.room_temperature ?? 0) / 10 } }),
      outside_temperature: (d) => dispatch({ type: "patch", patch: { outsideC: (d.outside_temperature ?? 0) / 10 } }),
      target_temperature: (d) => dispatch({ type: "patch", patch: { targetC: (d.target_temperature ?? 0) / 10 } }),
      source: (d) => {
        const patch = { source: d.source };
        const c = computePresetTargetC(stateRef.current, d.source);
        if (c != null) patch.targetC = c;
        dispatch({ type: "patch", patch });
      },
      "broadcast-thermostat": (d) => {
        const patch = {};
        const nextState = { ...stateRef.current };
        if (d.target_temperature != null) patch.targetC = d.target_temperature / 10;
        if (d.room_temperature != null) patch.roomC = d.room_temperature / 10;
        if (d.outside_temperature != null) patch.outsideC = d.outside_temperature / 10;
        if (d.oo != null) patch.oo = d.oo;
        if (d.source != null) {
          patch.source = d.source;
          nextState.source = d.source;
        }
        if (d.standard_week != null) {
          patch.week = transitionsToWeek(d.standard_week);
          nextState.week = patch.week;
        }
        if (d.exceptions != null) patch.exceptions = d.exceptions;
        if (d.pause_setpoint != null) patch.pauseSetpoint = d.pause_setpoint;
        if (d.pause_dhw != null) patch.pauseDhw = !!d.pause_dhw;
        const otPatch = {};
        for (const [k, v] of Object.entries(d)) {
          if (k.startsWith("ot") || k.startsWith("parsed_ot")) otPatch[k] = v;
        }
        if (Object.keys(otPatch).length) {
          patch.ot = { ...stateRef.current.ot, ...otPatch };
        }
        if (d.target_temperature == null && (d.source != null || d.standard_week != null)) {
          const c = computePresetTargetC(nextState, nextState.source);
          if (c != null) patch.targetC = c;
        }
        if (Object.keys(patch).length) dispatch({ type: "patch", patch });
      },
    });
    return off;
  }, []);

  // A failed save used to fail silently while the screen kept showing the
  // change. Say so, and reload what the server really has.
  const saveFailed = (err) => {
    console.error(err);
    dispatch({ type: "patch", patch: { saveError: Date.now() } });
    fetchModel()
      .then((m) => dispatch({ type: "hydrate", model: m }))
      .catch((e) => console.error("model refetch after failed save", e));
  };

  // Mutators
  const actions = {
    async setTargetC(c) {
      const rounded = Math.round(c * 10) / 10;
      dispatch({ type: "patch", patch: { targetC: rounded, source: SRC_MANUAL } });
      try {
        await putThermostat({ target_temperature: rounded });
      } catch (e) {
        saveFailed(e);
      }
    },
    async pause() {
      // Show the Pause setpoint right away; the thermostat's reported csv
      // (target_temperature from the server) replaces it on its next poll.
      const patch = { source: SRC_PAUSE, targetC: stateRef.current.pauseSetpoint / 10 };
      dispatch({ type: "patch", patch });
      try { await pauseDevice(); } catch (e) { saveFailed(e); }
    },
    async unpause() {
      const patch = { source: SRC_STD_WEEK };
      const c = computePresetTargetC(stateRef.current, SRC_STD_WEEK);
      if (c != null) patch.targetC = c;
      dispatch({ type: "patch", patch });
      try { await unpauseDevice(); } catch (e) { saveFailed(e); }
    },
    setWeekLocal(week) {
      dispatch({ type: "setWeek", week });
    },
    async commitWeek(week = stateRef.current.week) {
      try {
        await putThermostat({ standard_week: weekToTransitions(week) });
        if (stateRef.current.source === SRC_STD_WEEK) {
          const c = computePresetTargetC({ ...stateRef.current, week }, SRC_STD_WEEK);
          if (c != null) dispatch({ type: "patch", patch: { targetC: c } });
        }
      } catch (e) {
        saveFailed(e);
      }
    },
    async setWeek(week) {
      dispatch({ type: "setWeek", week });
      try {
        await putThermostat({ standard_week: weekToTransitions(week) });
        if (stateRef.current.source === SRC_STD_WEEK) {
          const c = computePresetTargetC({ ...stateRef.current, week }, SRC_STD_WEEK);
          if (c != null) dispatch({ type: "patch", patch: { targetC: c } });
        }
      } catch (e) {
        saveFailed(e);
      }
    },
    async setExceptions(exceptions) {
      dispatch({ type: "patch", patch: { exceptions } });
      try {
        await putThermostat({ exceptions });
      } catch (e) {
        saveFailed(e);
      }
    },
    async setSetting(key, value) {
      dispatch({ type: "patch", patch: { [key]: value } });
      try {
        await putSettings({ [key]: value });
      } catch (e) {
        saveFailed(e);
      }
    },
    setPredefinedTemperature(key, tenths) {
      const next = { ...stateRef.current.predefinedTemperatures, [key]: tenths };
      dispatch({ type: "patch", patch: { predefinedTemperatures: next } });
      clearTimeout(predTempTimer.current);
      predTempTimer.current = setTimeout(async () => {
        try {
          await putThermostat({ predefined_temperatures: stateRef.current.predefinedTemperatures });
        } catch (e) {
          saveFailed(e);
        }
      }, 600);
    },
    // Pause setpoint in tenths of °C. Debounced: every change sends the thermostat a new calendar.
    setPauseSetpoint(tenths) {
      const next = Math.max(PAUSE_SETPOINT_MIN, Math.min(PAUSE_SETPOINT_MAX, Math.round(tenths)));
      dispatch({ type: "patch", patch: { pauseSetpoint: next } });
      clearTimeout(pauseTimer.current);
      pauseTimer.current = setTimeout(async () => {
        try {
          await putThermostat({ pause_setpoint: stateRef.current.pauseSetpoint / 10 });
        } catch (e) {
          saveFailed(e);
        }
      }, 800);
    },
    async setPauseDhw(on) {
      dispatch({ type: "patch", patch: { pauseDhw: !!on } });
      try {
        await putThermostat({ pause_dhw: !!on });
      } catch (e) {
        saveFailed(e);
      }
    },
    async setDhwPrograms(programs) {
      dispatch({ type: "patch", patch: { dhwPrograms: programs } });
      try {
        await putThermostat({ dhw_programs: programs });
      } catch (e) {
        saveFailed(e);
      }
    },
    async bumpCalib(d) {
      const next = Math.max(-25, Math.min(25, (stateRef.current.ta || 0) + d));
      await actions.setSetting("ta", next);
    },
    async bumpDim(d) {
      const next = Math.max(0, Math.min(100, (stateRef.current.dim || 0) + d));
      await actions.setSetting("dim", next);
    },
  };

  return [state, actions, dispatch];
}
