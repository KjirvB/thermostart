// App state: the thermostat model, live updates and every change the app makes.
//
// The model is /ui/v2/api/model (thermostart/ui/app_api.py): temperatures in
// tenths, plus location, live and capabilities. Socket events patch it; a
// change shows at once and is rolled back with a message if the server
// refuses it.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import { api, INITIAL_MODEL } from "./api.js";
import DE from "./lib/i18n-de.js";
import { addLanguage, langFromLocale, setLang, t } from "./lib/i18n.js";
import { localNow, PROGRAMS, scheduledAt, SOURCE } from "./lib/schedule.js";

addLanguage("de", DE);

const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

export function StoreProvider({ children }) {
  const [model, setModel] = useState(INITIAL_MODEL);
  const [failed, setFailed] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [clock, setClock] = useState(() => Date.now());
  const modelRef = useRef(model);
  modelRef.current = model;

  setLang(langFromLocale(model?.locale));

  // ── messages ──

  const dismiss = useCallback((id) => setToasts((list) => list.filter((x) => x.id !== id)), []);
  // action: { label, run }
  const toast = useCallback(
    (message, { error = false, action = null } = {}) => {
      const id = Math.random().toString(36).slice(2);
      setToasts((list) => [...list.slice(-2), { id, message, error, action }]);
      setTimeout(() => dismiss(id), error || action ? 8000 : 3500);
    },
    [dismiss]
  );

  // ── loading and live updates ──

  const refresh = useCallback(async () => {
    try {
      setModel(await api.model());
      setFailed(false);
    } catch {
      if (!modelRef.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!INITIAL_MODEL) refresh();
  }, [refresh]);

  useEffect(() => {
    const socket = io({ path: "/socket.io" });
    const patch = (p) => setModel((m) => (m ? { ...m, ...p } : m));
    let connected = false;
    socket.on("connect", () => {
      // Events missed while disconnected are not replayed: reload.
      if (connected) refresh();
      connected = true;
    });
    socket.on("room_temperature", (d) => patch({ room_temperature: d.room_temperature }));
    socket.on("target_temperature", (d) => patch({ target_temperature: d.target_temperature }));
    socket.on("outside_temperature", (d) => patch({ outside_temperature: d.outside_temperature }));
    socket.on("source", (d) => patch({ source: d.source }));
    socket.on("broadcast-thermostat", patch);
    socket.on("live", (d) => patch({ live: d }));
    return () => socket.close();
  }, [refresh]);

  // Nothing is pushed when the thermostat stops checking in, so ask every
  // 30 s. This also keeps the clock current.
  useEffect(() => {
    const id = setInterval(() => {
      setClock(Date.now());
      api.live().then(
        (live) => setModel((m) => (m ? { ...m, live } : m)),
        () => {}
      );
    }, 30000);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setClock(Date.now());
      refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // ── changes ──

  // Show the patch, send it, and put the patched keys back if the server
  // refuses. Resolves to the server's answer, or false when it failed.
  const change = useCallback(
    async (patchOf, call) => {
      const before = modelRef.current;
      const patch = patchOf(before);
      setModel((m) => ({ ...m, ...patch }));
      try {
        return (await call()) || true;
      } catch (e) {
        setModel((m) => {
          const back = { ...m };
          for (const key of Object.keys(patch)) back[key] = before[key];
          return back;
        });
        const reason = e.status === 400 && e.message ? ` (${e.message})` : "";
        toast(t("Couldn't save. Your change didn't reach the server.") + reason, { error: true });
        return false;
      }
    },
    [toast]
  );

  const actions = useMemo(
    () => ({
      // Tenths. The thermostat keeps it until its next switch.
      setTarget: (tenths) =>
        change(
          () => ({ target_temperature: tenths, source: SOURCE.SERVER }),
          () => api.put({ target_temperature: tenths / 10 })
        ),
      pause: () =>
        change(
          (m) => ({ source: SOURCE.PAUSE, target_temperature: m.pause_setpoint ?? m.target_temperature }),
          api.pause
        ),
      // Back to the schedule, from a pause or a change by hand.
      resume: () =>
        change((m) => {
          const now = scheduledAt(m, localNow(m.location?.timezone));
          return {
            source: now.exception ? SOURCE.EXCEPTION : SOURCE.WEEK,
            target_temperature: m.predefined_temperatures?.[now.key] ?? m.target_temperature,
          };
        }, api.unpause),
      savePauseTemp: (tenths) =>
        change(
          () => ({ pause_setpoint: tenths }),
          () => api.put({ pause_setpoint: tenths / 10 })
        ),
      savePauseWater: (on) =>
        change(
          () => ({ pause_dhw: on }),
          () => api.put({ pause_dhw: on })
        ),
      saveProgramTemp: (key, tenths) =>
        change(
          (m) => ({ predefined_temperatures: { ...m.predefined_temperatures, [key]: tenths } }),
          () => api.put({ predefined_temperatures: { [key]: tenths } })
        ),
      saveProgramWater: (key, on) => {
        // The server replaces the whole value, so send every program.
        const kept = modelRef.current.dhw_programs || {};
        const next = Object.fromEntries(PROGRAMS.map((p) => [p.key, (p.key === key ? on : kept[p.key]) ? 1 : 0]));
        return change(
          () => ({ dhw_programs: next }),
          () => api.put({ dhw_programs: next })
        );
      },
      saveWeek: (week) =>
        change(
          () => ({ standard_week: week }),
          () => api.put({ standard_week: week })
        ),
      saveExceptions: (exceptions) =>
        change(
          () => ({ exceptions }),
          () => api.put({ exceptions })
        ),
      saveSettings: (patch) =>
        change(
          () => patch,
          () => api.settings(patch)
        ),
      saveLocation: async (id) => {
        const answer = await change(
          () => ({}),
          () => api.setLocation(id)
        );
        if (answer) setModel((m) => ({ ...m, location: answer.location }));
        return answer;
      },
    }),
    [change]
  );

  // The thermostat's own clock ("fake UTC" ms, see lib/schedule.js).
  const timeZone = model?.location?.timezone;
  const now = useMemo(() => localNow(timeZone, new Date(clock)), [timeZone, clock]);

  return <Ctx.Provider value={{ model, failed, refresh, actions, toast, toasts, dismiss, now }}>{children}</Ctx.Provider>;
}
