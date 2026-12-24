// Boiler: what the boiler reports. Every value comes from the raw OpenTherm
// fields (model.ot<ID>) and shows only when model.capabilities says the boiler
// reports it. What it doesn't report is named once, below the cards.
import React, { useState } from "react";
import { Head, Icon } from "../components/ui.jsx";
import { boilerFlags, DEAD, f88, hasFault, reports } from "../lib/boiler.js";
import { cap, hhmm } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { localFromEpoch } from "../lib/schedule.js";
import { useStore } from "../store.jsx";

const capability = (model, id) => (model.capabilities || {})[`ot${id}`] || "unknown";
const value = (model, id) => (reports(model, `ot${id}`) ? f88(model[`ot${id}`]) : null);
const missing = (raw) => raw === null || raw === undefined || raw === DEAD;
// 48 -> "48°", 47.53 -> "47.5°"
const degrees = (v) => `${Math.round(v * 10) / 10}°`;

const CONNECTION = { opentherm: "OpenTherm · live", lost: "OpenTherm lost", detecting: "Connecting", onoff: "On/off control" };

export default function Boiler() {
  const { model } = useStore();
  const live = model.live || {};
  const mode = CONNECTION[live.boiler_mode] ? live.boiler_mode : "detecting";
  return (
    <div className="stack" style={{ gap: 12 }}>
      <Head eyebrow={live.online === false ? t("Offline") : t(CONNECTION[mode])} title={t("Boiler")} />
      {live.online === false ? <p className="alert warn">{t("Offline. Showing the last readings.")}</p> : null}
      {hasFault(model) ? <Fault fault={live.fault || {}} /> : null}
      {mode === "opentherm" ? <Readings model={model} /> : null}
      {mode === "lost" ? <Lost model={model} live={live} /> : null}
      {mode === "detecting" ? (
        <Notice title={t("Looking for the boiler")}>
          {t(
            "The thermostat is checking whether the boiler talks OpenTherm. That takes about a minute after it starts; this page fills in once it knows."
          )}
        </Notice>
      ) : null}
      {mode === "onoff" ? <OnOff hv={live.hv} /> : null}
    </div>
  );
}

const Notice = ({ title, children }) => (
  <section className="card">
    <h2 className="h2">{title}</h2>
    <p style={{ marginTop: 8, fontSize: 14, lineHeight: 1.5, color: "var(--ink-1)" }}>{children}</p>
  </section>
);

function Fault({ fault }) {
  const code = fault.boiler_error > 0 ? fault.boiler_error : null;
  return (
    <section className="alert bad" role="alert" style={{ padding: 16, borderRadius: 16 }}>
      <h2 className="h2" style={{ marginBottom: 6 }}>
        {t("The boiler reports a fault")}
      </h2>
      {code !== null ? t("Error code {code}.", { code }) : t("The boiler sends no error code.")}{" "}
      {fault.id5 ? `${t("Fault details (OpenTherm ID 5): {id5}.", { id5: fault.id5 })} ` : ""}
      {t("See the boiler's display or manual.")}
    </section>
  );
}

function Lost({ model, live }) {
  // otime: seconds since the boiler last answered, as of the last check-in.
  const known = live.last_seen && live.otime !== null && live.otime !== undefined;
  const time = known ? hhmm(localFromEpoch(live.last_seen - live.otime, model.location?.timezone)) : null;
  return (
    <section className="alert bad" role="alert" style={{ padding: 16, borderRadius: 16 }}>
      <h2 className="h2" style={{ marginBottom: 6 }}>
        {t("Lost contact with the boiler")}
      </h2>
      {time ? `${t("Not heard from the boiler since {time}", { time })}. ` : ""}
      {t("The thermostat keeps trying to reconnect. Meanwhile, the boiler's own display shows what it does.")}{" "}
      {t("If it doesn't come back, check the wires between thermostat and boiler.")}
    </section>
  );
}

function OnOff({ hv }) {
  return (
    <>
      {hv === 0 || hv === 1 ? (
        <section className="card">
          <h2 className="lab">{t("Heating switched on")}</h2>
          <p className="d" style={{ marginTop: 8, fontSize: 24 }}>
            {hv === 1 ? t("Yes") : t("No")}
          </p>
        </section>
      ) : null}
      <Notice title={t("On/off control")}>
        {t(
          "Your thermostat switches the boiler on and off, without OpenTherm. Heating follows your schedule, but the boiler sends no readings."
        )}{" "}
        {t("Does your boiler talk OpenTherm? Restart the thermostat: it only looks for OpenTherm in the first minute after starting.")}
      </Notice>
    </>
  );
}

// ── OpenTherm readings ──

const CARD_IDS = [1, 17, 18, 19, 25, 26, 27, 28, 56];

function Readings({ model }) {
  const flow = value(model, 25);
  const pressure = value(model, 18);
  return (
    <>
      <Activity model={model} />
      {/* The server needs about 20 polls to know what the boiler reports. */}
      {CARD_IDS.every((id) => capability(model, id) === "unknown") ? (
        <p className="alert">{t("Readings appear in about two minutes.")}</p>
      ) : null}
      {flow !== null ? <Water out={flow} back={value(model, 28)} asked={value(model, 1)} /> : null}
      {pressure !== null ? <Pressure bar={pressure} /> : null}
      <Tiles model={model} />
      <NotReported model={model} />
      <Details model={model} />
    </>
  );
}

function Activity({ model }) {
  if (missing(model.ot0)) return null;
  const on = boilerFlags(model.ot0);
  const fault = hasFault(model);
  const active = on.heating || on.hotWater || on.flame || on.cooling;
  let title = t("Not heating right now");
  if (on.hotWater) title = t("Heating hot water");
  else if (on.heating) title = t("Heating the house");
  else if (on.cooling) title = t("Cooling the house");
  else if (on.flame) title = t("Flame on");
  const tags = [
    [on.flame, t("Flame on"), t("Flame off")],
    [on.heating, t("Heating on"), t("Heating off")],
    [on.hotWater, t("Hot water running"), t("Hot water idle")],
    [on.cooling, t("Cooling on"), t("Cooling off")],
  ];
  return (
    <section className="card" style={active ? { background: "var(--p-home-b)" } : undefined}>
      <h2 className="h2 row" style={{ gap: 9 }}>
        <Icon name="boiler" size={22} color={active ? "var(--ember-text)" : "var(--ink-3)"} />
        {title}
      </h2>
      <ul className="tags" aria-label={t("Boiler status")}>
        {tags.map(([yes, onText, offText]) => (
          <li key={onText} className={yes ? "on" : undefined}>
            {yes ? onText : offText}
          </li>
        ))}
        <li className={fault ? "bad" : undefined}>{fault ? t("Fault") : t("No fault")}</li>
      </ul>
    </section>
  );
}

function Water({ out, back, asked }) {
  const reading = (v, label, second) => (
    <div style={second ? { paddingLeft: 18, borderLeft: "1px solid var(--line)" } : undefined}>
      <p className="d" style={{ fontSize: 38, lineHeight: "44px" }}>
        {degrees(v)}
      </p>
      <p style={{ marginTop: 10, fontSize: 13, color: "var(--ink-1)" }}>{label}</p>
    </div>
  );
  return (
    <section className="card">
      <h2 className="lab">{t("Water to the radiators")}</h2>
      <div className="two" style={{ gap: 0, marginTop: 14 }}>
        {reading(out, t("Going out"))}
        {back !== null ? reading(back, t("Coming back"), true) : null}
      </div>
      {asked !== null ? (
        <p style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)", fontSize: 14, color: "var(--ink-1)" }}>
          {asked > 0 ? t("Asked for {temp}", { temp: degrees(asked) }) : t("No heat asked")}
        </p>
      ) : null}
    </section>
  );
}

// On a scale of 0 to 3.5 bar, with the usual safety valve at 3.
function Pressure({ bar }) {
  const shown = bar.toFixed(1);
  return (
    <section className="card">
      <div className="row between">
        <h2 className="lab">{t("Water pressure")}</h2>
        <span className="row" style={{ gap: 8, alignItems: "baseline" }}>
          <span className="d" style={{ fontSize: 24, lineHeight: "30px" }}>
            {shown}
          </span>
          <span className="m" style={{ fontSize: 12, color: "var(--ink-2)" }}>
            {t("bar")}
          </span>
        </span>
      </div>
      <div
        className="pressure"
        role="img"
        aria-label={t("Pressure {p} bar; a heating system's safety valve usually opens at 3 bar", { p: shown })}
      >
        <i style={{ width: `${Math.min(100, Math.max(0, (bar / 3.5) * 100))}%` }} />
        <b />
      </div>
      <div className="hours" aria-hidden="true" style={{ marginTop: 8 }}>
        <span>0</span>
        <span style={{ color: "var(--bad)" }}>{t("safety valve, usually 3")}</span>
      </div>
    </section>
  );
}

function Tiles({ model }) {
  const tiles = [];
  const flame = value(model, 17);
  if (flame !== null) tiles.push([t("Flame size"), `${Math.round(flame)}%`, t("0% = lowest output")]);

  const temp = value(model, 26);
  const setpoint = value(model, 56);
  if (temp !== null || setpoint !== null) {
    const flow = value(model, 19);
    const tap = flow === null ? "" : flow > 0 ? t("{n} l/min", { n: flow.toFixed(1) }) : t("No tap running");
    const setTo = setpoint === null ? "" : t("set to {temp}", { temp: degrees(setpoint) });
    if (temp === null) tiles.push([t("Hot water"), cap(setTo), tap]);
    else tiles.push([t("Hot water"), degrees(temp), [setTo, tap].filter(Boolean).join(" · ")]);
  }

  const outside = model.outside_source === "boiler" ? f88(model.ot27) : model.outside_source === "weather" ? model.outside_temperature / 10 : null;
  if (outside !== null) {
    tiles.push([t("Outside"), degrees(outside), model.outside_source === "boiler" ? t("Boiler's outside sensor") : t("From the weather service")]);
  }
  if (!tiles.length) return null;
  return (
    <div className="two">
      {tiles.map(([label, main, note]) => (
        <section key={label} className="card">
          <h2 className="lab">{label}</h2>
          <p className="d" style={{ marginTop: 8, fontSize: 24 }}>
            {main}
          </p>
          <p className="note" style={{ marginTop: 4 }}>
            {note}
          </p>
        </section>
      ))}
    </div>
  );
}

// [ID, name when not supported, name when it is always 0]
const NAMES = [
  [17, "flame size", "flame size (always 0%)"],
  [26, "hot water temperature", "hot water temperature (always 0)"],
  [18, "water pressure", "water pressure"],
  [25, "the temperature of the water going out", "the temperature of the water going out"],
  [28, "the temperature of the water coming back", "the temperature of the water coming back"],
];

function NotReported({ model }) {
  const items = NAMES.flatMap(([id, no, zero]) => ({ no: [t(no)], zero: [t(zero)] })[capability(model, id)] || []);
  if (!items.length) return null;
  const last = items.pop();
  return (
    <section className="card">
      <h2 className="lab">{t("Not reported by this boiler")}</h2>
      <p style={{ marginTop: 8, fontSize: 14, lineHeight: 1.45, color: "var(--ink-1)" }}>
        {cap(items.length ? t("{list} and {last}", { list: items.join(", "), last }) : last)}.
      </p>
    </section>
  );
}

// ── every ID the server reads ──

const IDS = [
  [0, "Status flags"],
  [1, "Heating water asked", " °C"],
  [17, "Modulation (flame size)", " %"],
  [18, "Water pressure", " bar"],
  [19, "Hot water flow", " l/min"],
  [25, "Water going out", " °C"],
  [26, "Hot water temperature", " °C"],
  [27, "Outside sensor", " °C"],
  [28, "Water coming back", " °C"],
  [34, "Heat exchanger temperature", " °C"],
  [56, "Hot water setpoint", " °C"],
  [125, "OpenTherm version", ""],
];

function flagsText(raw) {
  const f = boilerFlags(raw);
  const on = [
    f.heating && t("heating"),
    f.hotWater && t("hot water"),
    f.flame && t("flame"),
    f.cooling && t("cooling"),
    f.fault && t("fault"),
    f.diagnostic && t("diagnostic"),
  ].filter(Boolean);
  return on.length ? on.join(" · ") : t("idle");
}

function reading(model, id, unit) {
  const c = capability(model, id);
  const raw = model[`ot${id}`];
  if (c === "no") return t("not supported");
  if (c === "zero") return t("always 0");
  // Before enough polls only a value other than 0 is surely real.
  if (missing(raw) || (c === "unknown" && raw === 0)) return t("waiting for data");
  return id === 0 ? flagsText(raw) : `${f88(raw).toFixed(id === 17 ? 0 : 1)}${unit}`;
}

const DETAILS_KEY = "ui.boilerDetails"; // open or closed, on this device

function Details({ model }) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(DETAILS_KEY) === "open";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(DETAILS_KEY, open ? "closed" : "open");
    } catch {
      /* private mode: just for this visit */
    }
  };
  return (
    <section className="card" style={{ padding: "0 16px" }}>
      <button type="button" className="fold" aria-expanded={open} onClick={toggle}>
        {t("Technical details")}
        <span className="m" style={{ fontSize: 12, fontWeight: 400, color: "var(--ink-2)" }}>
          {open ? t("Hide") : t("Show")}
        </span>
      </button>
      {open ? (
        <div style={{ paddingBottom: 10 }}>
          {IDS.map(([id, name, unit]) => (
            <div key={id} className="idrow" style={{ overflowWrap: "anywhere" }}>
              <span style={{ width: 44, flexShrink: 0, color: "var(--ink-3)" }}>ID {id}</span>
              <span className="grow">{t(name)}</span>
              <span style={{ flexShrink: 0, maxWidth: "50%", textAlign: "right" }}>{reading(model, id, unit)}</span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
