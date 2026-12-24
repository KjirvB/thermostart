// Shell of the v3 app: theme, routes, bottom navigation, messages.
import React, { useEffect, useState } from "react";
import { t } from "../src/lib/i18n.js";
import { useStore } from "./store.jsx";
import { LoadFailed, Nav, Skeleton, Toasts, useRoute } from "./components/ui.jsx";
import Home from "./screens/Home.jsx";
import History from "./screens/History.jsx";
import Boiler from "./screens/Boiler.jsx";
import ScheduleDay from "./screens/ScheduleDay.jsx";
import ScheduleWeek from "./screens/ScheduleWeek.jsx";
import BlockEdit from "./screens/BlockEdit.jsx";
import Programs from "./screens/Programs.jsx";
import Agenda from "./screens/Agenda.jsx";
import ExceptionEdit from "./screens/ExceptionEdit.jsx";
import Settings from "./screens/Settings.jsx";
import Account from "./screens/Account.jsx";

// path -> [screen, shows the bottom nav]
const ROUTES = {
  "/": [Home, true],
  "/history": [History, true],
  "/boiler": [Boiler, true],
  "/schedule": [ScheduleDay, true],
  "/schedule/week": [ScheduleWeek, true],
  "/schedule/block": [BlockEdit, false],
  "/programs": [Programs, true],
  "/agenda": [Agenda, true],
  "/agenda/edit": [ExceptionEdit, false],
  "/settings": [Settings, true],
  "/account": [Account, true],
};

// Christmas (an easter egg) wins in December unless switched off in Settings;
// otherwise light, dark or the system's choice.
export function effectiveTheme(prefs, nowMs, systemDark) {
  const december = new Date(nowMs).getUTCMonth() === 11;
  if (prefs.christmas === "always" || (prefs.christmas === "december" && december)) return "christmas";
  if (prefs.appearance === "dark" || prefs.appearance === "light") return prefs.appearance;
  return systemDark ? "dark" : "light";
}

function useSystemDark() {
  const query = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const [dark, setDark] = useState(query ? query.matches : false);
  useEffect(() => {
    if (!query) return undefined;
    const on = (e) => setDark(e.matches);
    query.addEventListener("change", on);
    return () => query.removeEventListener("change", on);
  }, [query]);
  return dark;
}

export default function App() {
  const { model, status, refresh, prefs, now } = useStore();
  const route = useRoute();
  const systemDark = useSystemDark();
  const theme = effectiveTheme(prefs, now, systemDark);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "light") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    root.style.colorScheme = theme === "light" ? "light" : "dark";
    try {
      localStorage.setItem("ts.v3.theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  if (!model) {
    return (
      <div className="ts-app">
        <main className="ts-main">
          {status === "error" ? (
            <div style={{ paddingTop: 60 }}>
              <LoadFailed onRetry={() => refresh().catch(() => {})} />
            </div>
          ) : (
            <div style={{ padding: "60px 16px 0" }} aria-busy="true" aria-label={t("Loading")}>
              <Skeleton height={32} width="40%" />
              <Skeleton height={300} style={{ marginTop: 16, borderRadius: 24 }} />
              <Skeleton height={160} style={{ marginTop: 14, borderRadius: 24 }} />
            </div>
          )}
        </main>
      </div>
    );
  }

  const [Screen, withNav] = ROUTES[route.path] || ROUTES["/"];
  return (
    <div className="ts-app">
      <main className="ts-main">
        <Screen route={route} theme={theme} />
      </main>
      {withNav ? <Nav path={route.path} /> : null}
      <Toasts />
    </div>
  );
}
