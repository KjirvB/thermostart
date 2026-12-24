// App state: the thermostat model, live updates and every change the app makes.
//
// The model is the server's /ui/v3/api/model (see thermostart/ui/v3.py): v2's
// thermostat payload (temperatures in tenths) plus location, live, capabilities.
// Socket events patch it; a change is applied at once and rolled back with a
// message if the server refuses it.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import { api, INITIAL_MODEL } from "./api.js";
import { langFromLocale, setLang, t } from "../src/lib/i18n.js";
import { localNow, scheduledAt, SOURCE } from "../src/lib/schedule.js";

const Ctx = createContext(null);

export function useStore() {
  return useContext(Ctx);
}

const PREFS_KEY = "ts.v3.prefs";
const DEFAULT_PREFS = { appearance: "system", christmas: "december" };

function loadPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function StoreProvider({ children }) {
  const [model, setModel] = useState(INITIAL_MODEL);
  const [status, setStatus] = useState(INITIAL_MODEL ? "ready" : "loading");
  const [toasts, setToasts] = useState([]);
  const [prefs, setPrefsState] = useState(loadPrefs);
  const [clock, setClock] = useState(Date.now());
  const [socketUp, setSocketUp] = useState(false);
  const modelRef = useRef(model);
  modelRef.current = model;

  setLang(langFromLocale(model?.locale));

  // ── messages ──

  const dismissToast = useCallback((id) => setToasts((list) => list.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (message, kind = "info", action = null) => {
      const id = Math.random().toString(36).slice(2);
      setToasts((list) => [...list.slice(-2), { id, message, kind, action }]);
      // Errors and messages with an action (Undo) stay longer, so they can be used.
      setTimeout(() => dismissToast(id), kind === "error" || action ? 8000 : 3500);
      return id;
    },
    [dismissToast]
  );

  // ── loading ──

  const refresh = useCallback(async () => {
    try {
      const next = await api.model();
      setModel(next);
      setStatus("ready");
      return next;
    } catch (e) {
      if (!modelRef.current) setStatus("error");
      throw e;
    }
  }, []);

  useEffect(() => {
    if (!INITIAL_MODEL) refresh().catch(() => {});
  }, [refresh]);

  // ── live updates ──

  useEffect(() => {
    const socket = io({ path: "/socket.io" });
    const patch = (p) => setModel((m) => (m ? { ...m, ...p } : m));
    socket.on("connect", () => {
      setSocketUp(true);
      // Events missed while disconnected are not replayed: reload once.
      refresh().catch(() => {});
    });
    socket.on("disconnect", () => setSocketUp(false));
    socket.on("room_temperature", (d) => patch({ room_temperature: d.room_temperature }));
    socket.on("target_temperature", (d) => patch({ target_temperature: d.target_temperature }));
    socket.on("source", (d) => patch({ source: d.source }));
    socket.on("outside_temperature", (d) => patch({ outside_temperature: d.outside_temperature }));
    socket.on("broadcast-thermostat", (d) => patch(d));
    socket.on("live", (d) => patch({ live: d }));
    return () => socket.close();
  }, [refresh]);

  // The live state says whether the thermostat is still checking in; nothing
  // is pushed when it stops, so ask every 30 s. Also keeps the clock current.
  useEffect(() => {
    const tick = async () => {
      setClock(Date.now());
      try {
        const live = await api.live();
        setModel((m) => (m ? { ...m, live } : m));
      } catch {
        /* the next tick tries again */
      }
    };
    const id = setInterval(tick, 30000);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        setClock(Date.now());
        refresh().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // ── changes ──

  // Apply a patch at once, send it, and put the patched keys back if the
  // server refuses. Returns the server's answer; rethrows the error.
  // options.silent: the screen shows its own error, no toast.
  const mutate = useCallback(
    async (patchFn, call, failMessage, options = {}) => {
      const before = modelRef.current;
      const patch = patchFn ? patchFn(before) : {};
      setModel((m) => ({ ...m, ...patch }));
      try {
        return await call();
      } catch (e) {
        setModel((m) => {
          const restored = { ...m };
          for (const key of Object.keys(patch)) restored[key] = before[key];
          return restored;
        });
        const reason = e && e.status === 400 && e.message ? ` (${e.message})` : "";
        if (!options.silent) toast((failMessage || t("Couldn't save. Your change didn't reach the server.")) + reason, "error");
        throw e;
      }
    },
    [toast]
  );

  const actions = useMemo(
    () => ({
      // Set the temperature (°C). The thermostat keeps it until its next
      // switch unless a hold is set.
      setTarget: (celsius) =>
        mutate(
          () => ({ target_temperature: Math.round(celsius * 10), source: SOURCE.SERVER }),
          () => api.put({ target_temperature: celsius })
        ),

      // Show the new state at once; the thermostat confirms at its next
      // check-in (every few seconds).
      pause: () =>
        mutate(
          (m) => ({
            source: SOURCE.PAUSE,
            target_temperature: m.pause_setpoint ?? m.target_temperature,
            live: m.live ? { ...m.live, hold: null } : m.live,
          }),
          () => api.pause()
        ),

      // Back to the schedule (ends a pause, an app or wall-unit change, a hold).
      resume: () =>
        mutate(
          (m) => {
            const nowMs = localNow(m.location?.timezone);
            const scheduled = scheduledAt(m, nowMs);
            const tenths = m.predefined_temperatures?.[scheduled.key];
            return {
              source: scheduled.exception ? SOURCE.EXCEPTION : SOURCE.WEEK,
              target_temperature: tenths ?? m.target_temperature,
              live: m.live ? { ...m.live, hold: null } : m.live,
            };
          },
          () => api.unpause()
        ),

      // kind: "next" (until the next switch), "hours" (with hours) or "forever".
      // setpoint (°C) defaults to the current target.
      setHold: async (kind, hours, setpointCelsius) => {
        const m = modelRef.current;
        const setpoint = setpointCelsius ?? (m.target_temperature || 0) / 10;
        const until = kind === "hours" ? Date.now() / 1000 + hours * 3600 : null;
        const hold = kind === "next" ? null : { kind, until, setpoint: Math.round(setpoint * 10) };
        const result = await mutate(
          (cur) => ({ live: { ...(cur.live || {}), hold } }),
          () => api.hold(kind === "hours" ? { kind, hours, setpoint } : { kind, setpoint })
        );
        setModel((cur) => ({ ...cur, live: { ...(cur.live || {}), hold: result.hold } }));
        return result;
      },

      // Pause temperature (°C, 5–20) and hot water while paused.
      savePause: ({ setpoint, dhw }) => {
        const body = {};
        const patch = {};
        if (setpoint !== undefined) {
          body.pause_setpoint = setpoint;
          patch.pause_setpoint = Math.round(setpoint * 10);
        }
        if (dhw !== undefined) {
          body.pause_dhw = !!dhw;
          patch.pause_dhw = !!dhw;
        }
        return mutate(() => patch, () => api.put(body));
      },

      // Program temperatures in tenths, only the ones that changed.
      savePrograms: (tenthsByKey) =>
        mutate(
          (m) => ({ predefined_temperatures: { ...m.predefined_temperatures, ...tenthsByKey } }),
          () => api.put({ predefined_temperatures: tenthsByKey })
        ),

      // Hot water per program: the whole dict (key -> 0/1).
      saveDhw: (dhwByKey) => mutate(() => ({ dhw_programs: dhwByKey }), () => api.put({ dhw_programs: dhwByKey })),

      saveWeek: (week) => mutate(() => ({ standard_week: week }), () => api.put({ standard_week: week })),

      saveExceptions: (exceptions) =>
        mutate(() => ({ exceptions }), () => api.put({ exceptions })),

      // ta, dim, sl, sd, locale, host, port, log_opentherm, log_retention_days
      saveSettings: (patch) => mutate(() => patch, () => api.settings(patch)),

      // Account shows the design's inline error, so no toast.
      setLocation: async (locationId) => {
        const result = await mutate(null, () => api.setLocation(locationId), null, { silent: true });
        setModel((m) => ({ ...m, location: result.location }));
        return result;
      },
    }),
    [mutate]
  );

  const setPrefs = useCallback((patch) => {
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* private mode: keep it for this visit */
      }
      return next;
    });
  }, []);

  // The thermostat's own clock ("fake UTC" ms, see schedule.js).
  const now = useMemo(() => localNow(model?.location?.timezone, new Date(clock)), [model?.location?.timezone, clock]);

  const value = {
    model,
    status,
    refresh,
    actions,
    toast,
    toasts,
    dismissToast,
    prefs,
    setPrefs,
    now,
    socketUp,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
