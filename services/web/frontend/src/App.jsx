// Shell: look, routes, navigation and messages.
import React, { useEffect } from "react";
import { t, tc } from "./lib/i18n.js";
import { useRoute } from "./router.js";
import { useStore } from "./store.jsx";
import { useTheme } from "./theme.js";
import { Icon, Status, Toasts } from "./components/ui.jsx";
import Home from "./screens/Home.jsx";
import History from "./screens/History.jsx";
import Schedule from "./screens/Schedule.jsx";
import Agenda from "./screens/Agenda.jsx";
import ExceptionEdit from "./screens/ExceptionEdit.jsx";
import Boiler from "./screens/Boiler.jsx";
import Settings from "./screens/Settings.jsx";
import Device from "./screens/Device.jsx";
import Place from "./screens/Place.jsx";

// path -> [screen, tab it belongs to, wide layout]
const ROUTES = {
  "/": [Home, "home", true],
  "/history": [History, "home"],
  "/schedule": [Schedule, "schedule", true],
  "/schedule/week": [Schedule, "schedule", true],
  "/agenda": [Agenda, "agenda"],
  "/agenda/edit": [ExceptionEdit, "agenda"],
  "/boiler": [Boiler, "boiler"],
  "/settings": [Settings, "settings"],
  "/settings/device": [Device, "settings"],
  "/settings/place": [Place, "settings"],
};

function Links({ tab, size }) {
  const items = [
    ["home", "/", tc("screen", "Home")],
    ["schedule", "/schedule", t("Schedule")],
    ["agenda", "/agenda", t("Agenda")],
    ["boiler", "/boiler", t("Boiler")],
    ["settings", "/settings", t("Settings")],
  ];
  return items.map(([key, to, label]) => (
    <a key={key} href={`#${to}`} aria-current={key === tab ? "page" : undefined}>
      <Icon name={key} size={size} />
      {label}
    </a>
  ));
}

const Brand = () => (
  <div className="brand">
    <span className="mark" aria-hidden="true" />
    Thermosmart
  </div>
);

export default function App() {
  const { model, failed, refresh } = useStore();
  const route = useRoute();
  const [look, setLook, theme] = useTheme();

  // Braces: Chrome returns a promise here, which React would call as a cleanup.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.path]);

  const [Screen, tab, wide] = ROUTES[route.path] || ROUTES["/"];
  const full = route.path === "/agenda/edit"; // its own Save button at the bottom
  return (
    <div className={`app${full ? " bare" : ""}`}>
      <aside className="sidebar">
        <Brand />
        <nav aria-label={t("Main")}>
          <Links tab={tab} size={18} />
        </nav>
      </aside>
      <div>
        <header className="topbar">
          <Brand />
          <Status />
        </header>
        <main className={`shell${wide ? " wide" : ""}`}>
          {model ? (
            <Screen route={route} theme={theme} look={look} setLook={setLook} />
          ) : failed ? (
            <div className="stack" style={{ paddingTop: 60 }} role="alert">
              <h1 className="h2">{t("Couldn't load the thermostat")}</h1>
              <p className="note">{t("Check your connection. The thermostat keeps running its schedule.")}</p>
              <button type="button" className="btn primary" onClick={refresh}>
                {t("Try again")}
              </button>
            </div>
          ) : (
            <p className="note" style={{ paddingTop: 60, textAlign: "center" }}>
              {t("Loading…")}
            </p>
          )}
        </main>
      </div>
      {full ? null : (
        <nav className="bottom-nav" aria-label={t("Main")}>
          <Links tab={tab} size={22} />
        </nav>
      )}
      <Toasts />
    </div>
  );
}
