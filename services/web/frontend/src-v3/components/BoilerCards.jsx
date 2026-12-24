// Cards of the Boiler screen. Every value comes from the raw OpenTherm
// fields (model.ot<ID>, decoded with f88/boilerFlags) and shows only when
// model.capabilities says the boiler reports it ("yes"). "no" (not
// supported) and "zero" (always 0) are named once in "This boiler doesn't
// report"; "unknown" (not enough polls yet) is not claimed either way.
import React, { useState } from "react";
import { t } from "../../src/lib/i18n.js";
import { DEAD, boilerFlags, f88 } from "../../src/lib/boiler.js";
import { InfoButton } from "./ui.jsx";

// ── values ──

export const capability = (model, id) => (model.capabilities || {})[`ot${id}`] || "unknown";
const has = (model, id) => capability(model, id) === "yes";
const value = (model, id) => f88(model[`ot${id}`]);

// 48 -> "48", 47.53 -> "47.5"
function short(v) {
  const s = (Math.round(v * 10) / 10).toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}
const degShort = (v) => `${short(v)}°`;

// A translated text with React nodes in its {holes}.
function fill(text, parts) {
  return text.split(/\{(\w+)\}/).map((piece, i) => (i % 2 ? <React.Fragment key={i}>{parts[piece]}</React.Fragment> : piece));
}

// ── styles (design: Boiler.dc.html) ──

const sectionTitle = { margin: 0, fontSize: 13, fontWeight: 600, color: "var(--t5E6472, #5E6472)" };
const bigCard = { margin: "12px 16px 0", padding: 16, background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 24 };
const noticeTitle = { fontFamily: "var(--font-display)", fontSize: 19, fontWeight: 600 };
const noticeText = { margin: "8px 0 0", fontSize: 14, lineHeight: 1.5, color: "var(--t3A3F4B, #3A3F4B)" };

const CHIP = {
  on: { background: "var(--b17181C, #17181C)", color: "#FFFFFF" },
  off: { background: "var(--bFFFFFF, #FFFFFF)", color: "var(--t3A3F4B, #3A3F4B)" },
  offIdle: { background: "var(--bECEEF3, #ECEEF3)", color: "var(--t3A3F4B, #3A3F4B)" },
  ok: { background: "var(--bD3F2E4, #D3F2E4)", color: "var(--t0F5132, #0F5132)" },
  bad: { background: "var(--bFDE7E7, #FDE7E7)", color: "var(--t8A1C1C, #8A1C1C)" },
};

function FlameIcon({ active }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      style={{ stroke: active ? "var(--ssC2410C, #C2410C)" : "var(--ss5E6472, #5E6472)", flexShrink: 0 }}
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 1 1.5 2 2 3 2-.5-2.5-1-4.5 0-7z" />
    </svg>
  );
}

// A card in the style of the design's notices (detecting, lost, on/off).
// `info`: the longer explanation, behind an ⓘ next to the title.
export function BoilerNotice({ title, tone, info, children, first = true }) {
  const red = tone === "red";
  return (
    <section
      style={{
        margin: `${first ? 14 : 12}px 16px 0`,
        padding: 20,
        background: red ? "var(--bFDE7E7, #FDE7E7)" : "var(--bFFFFFF, #FFFFFF)",
        borderRadius: 24,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <h2 style={{ margin: 0, ...noticeTitle, color: red ? "var(--t8A1C1C, #8A1C1C)" : undefined }}>{title}</h2>
        {info ? (
          <span style={{ margin: "-12px -12px -12px 0", display: "flex" }}>
            <InfoButton title={title}>{info}</InfoButton>
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}
export function BoilerNoticeText({ children, muted }) {
  return (
    <p style={muted ? { margin: "10px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--t5E6472, #5E6472)" } : noticeText}>{children}</p>
  );
}

// ── status: what the boiler does now, from ID 0 ──

export function hasFault(model) {
  return boilerFlags(model.ot0).fault || (model.live?.fault?.boiler_error ?? 0) > 0;
}

export function BoilerStatus({ model }) {
  const raw = model.ot0;
  if (raw === null || raw === undefined || raw === DEAD) return null;
  const flags = boilerFlags(raw);
  const fault = hasFault(model);
  const active = flags.heating || flags.hotWater || flags.flame || flags.cooling;
  let title = t("Not heating right now");
  if (flags.hotWater) title = t("Heating hot water");
  else if (flags.heating) title = t("Heating the house");
  else if (flags.cooling) title = t("Cooling the house");
  else if (flags.flame) title = t("Flame on");

  const off = active ? CHIP.off : CHIP.offIdle;
  const chips = [
    [flags.flame ? t("Flame on") : t("Flame off"), flags.flame ? CHIP.on : off],
    [flags.heating ? t("Heating on") : t("Heating off"), flags.heating ? CHIP.on : off],
    [flags.hotWater ? t("Hot water running") : t("Hot water idle"), flags.hotWater ? CHIP.on : off],
    [flags.cooling ? t("Cooling on") : t("Cooling off"), flags.cooling ? CHIP.on : off],
    [fault ? t("Fault") : t("No fault"), fault ? CHIP.bad : CHIP.ok],
  ];
  return (
    <section
      style={{
        margin: "14px 16px 0",
        padding: "16px 18px",
        background: active ? "var(--bFFE6D4, #FFE6D4)" : "var(--bFFFFFF, #FFFFFF)",
        borderRadius: 24,
      }}
    >
      <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontFamily: "var(--font-display)", fontSize: 19, fontWeight: 600 }}>
        <FlameIcon active={active} />
        {title}
      </h2>
      <ul
        aria-label={t("Boiler status")}
        style={{ margin: "12px 0 0", padding: 0, listStyle: "none", display: "flex", flexWrap: "wrap", gap: 6, fontSize: 12, fontWeight: 600 }}
      >
        {chips.map(([label, style]) => (
          <li key={label} style={{ height: 28, padding: "0 10px", borderRadius: 14, display: "flex", alignItems: "center", ...style }}>
            {label}
          </li>
        ))}
      </ul>
    </section>
  );
}

// The fault code from hlp (BE) and ID 5 when the boiler reports a fault.
export function BoilerFault({ model }) {
  if (!hasFault(model)) return null;
  const f = model.live?.fault || {};
  const code = (f.boiler_error ?? 0) > 0 ? f.boiler_error : null;
  return (
    <BoilerNotice title={t("The boiler reports a fault")} tone="red" first={false}>
      <p role="alert" style={noticeText}>
        {code !== null ? t("Error code {code}.", { code }) : t("The boiler sends no error code.")}
        {f.id5 ? ` ${t("Fault details (OpenTherm ID 5): {id5}.", { id5: f.id5 })}` : ""}{" "}
        {t("See the boiler's display or manual.")}
      </p>
    </BoilerNotice>
  );
}

// ── water to the radiators (IDs 25, 28, 1) ──

export function BoilerWater({ model }) {
  const out = has(model, 25) ? value(model, 25) : null;
  if (out === null) return null;
  const back = has(model, 28) ? value(model, 28) : null;
  const asked = has(model, 1) ? value(model, 1) : null;
  const tile = (label, v, bg) => (
    <div style={{ padding: 12, borderRadius: 16, background: bg }}>
      <div style={{ fontSize: 12, color: "var(--t3A3F4B, #3A3F4B)" }}>{label}</div>
      <div style={{ fontFamily: "var(--font-display)", fontSize: 26, fontWeight: 700 }}>{degShort(v)}</div>
    </div>
  );
  return (
    <section style={bigCard}>
      <h2 style={sectionTitle}>{t("Water to the radiators")}</h2>
      <div
        style={{
          marginTop: 10,
          display: "grid",
          gridTemplateColumns: back !== null ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)",
          gap: 8,
        }}
      >
        {tile(t("Going out →"), out, "var(--bFFF1E8, #FFF1E8)")}
        {back !== null ? tile(t("← Coming back"), back, "var(--bEEF3FD, #EEF3FD)") : null}
      </div>
      {asked !== null ? (
        <p style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.45, color: "var(--t3A3F4B, #3A3F4B)" }}>
          {asked > 0
            ? fill(t("Asked for {temp}"), { temp: <b>{degShort(asked)}</b> })
            : t("No heat asked")}
        </p>
      ) : null}
    </section>
  );
}

// ── water pressure (ID 18), on a 0–3.5 bar scale with the 3 bar valve ──

export function BoilerPressure({ model }) {
  const p = has(model, 18) ? value(model, 18) : null;
  if (p === null) return null;
  const shown = p.toFixed(1);
  const pct = Math.min(100, Math.max(0, (p / 3.5) * 100));
  return (
    <section style={bigCard}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <h2 style={sectionTitle}>{t("Water pressure")}</h2>
        <span style={{ fontFamily: "var(--font-display)", fontSize: 24, fontWeight: 700 }}>
          {shown} <span style={{ fontSize: 14, fontWeight: 500 }}>{t("bar")}</span>
        </span>
      </div>
      <div
        role="img"
        aria-label={t("Pressure {p} bar; a heating system's safety valve usually opens at 3 bar", { p: shown })}
        style={{ position: "relative", marginTop: 12, height: 10, borderRadius: 5, background: "var(--bECEEF3, #ECEEF3)" }}
      >
        <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, background: "#A6E3C8", borderRadius: 5, width: `${pct.toFixed(1)}%` }} />
        <div style={{ position: "absolute", left: "85.7%", top: -4, width: 2, height: 18, background: "#B42318" }} />
      </div>
      <div aria-hidden="true" style={{ marginTop: 6, display: "flex", fontSize: 11, color: "var(--t5E6472, #5E6472)" }}>
        <span>0</span>
        <span style={{ marginLeft: "auto", marginRight: "4%", color: "var(--tB42318, #B42318)" }}>{t("safety valve, usually 3")}</span>
      </div>
    </section>
  );
}

// ── tiles: flame size (17), hot water (26, 56, 19), outside ──

function hotWaterTile(model) {
  const temp = has(model, 26) ? value(model, 26) : null;
  const setpoint = has(model, 56) ? value(model, 56) : null;
  if (temp === null && setpoint === null) return null;
  const flow = has(model, 19) ? value(model, 19) : null;
  const running = flow !== null && flow > 0;
  const flowText = flow === null ? "" : running ? t("{n} l/min", { n: flow.toFixed(1) }) : t("No tap running");
  if (temp !== null) {
    return {
      label: t("Hot water"),
      value: degShort(temp),
      sub: setpoint !== null ? t("set to {temp}", { temp: degShort(setpoint) }) : "",
      note: flowText,
    };
  }
  return {
    label: t("Hot water"),
    value: t("set to {temp}", { temp: degShort(setpoint) }),
    sub: flowText,
  };
}

function outsideTile(model) {
  if (model.outside_source === "boiler") {
    const v = value(model, 27);
    if (v === null) return null;
    return { label: t("Outside"), value: degShort(v), sub: t("Boiler's outside sensor") };
  }
  if (model.outside_source === "weather") {
    const tenths = model.outside_temperature;
    if (tenths === null || tenths === undefined) return null;
    const noSensor = ["no", "zero"].includes(capability(model, 27));
    return {
      label: t("Outside"),
      value: degShort(tenths / 10),
      sub: t("From the weather service"),
      note: noSensor ? t("The boiler has no outside sensor") : "",
    };
  }
  return null;
}

export function BoilerTiles({ model }) {
  const tiles = [];
  const modulation = has(model, 17) ? value(model, 17) : null;
  if (modulation !== null) {
    tiles.push({
      label: t("Flame size"),
      value: `${Math.round(modulation)}%`,
      sub: t("0% = lowest output"),
    });
  }
  const hot = hotWaterTile(model);
  if (hot) tiles.push(hot);
  const outside = outsideTile(model);
  if (outside) tiles.push(outside);
  if (!tiles.length) return null;
  return (
    <section style={{ margin: "12px 16px 0", display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
      {tiles.map((tile) => (
        <div key={tile.label} style={{ padding: 14, background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 20 }}>
          <h2 style={{ margin: 0, fontSize: 12, fontWeight: 400, color: "var(--t5E6472, #5E6472)" }}>{tile.label}</h2>
          <div style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 700, marginTop: 2 }}>{tile.value}</div>
          {tile.sub ? <div style={{ fontSize: 12, color: "var(--t3A3F4B, #3A3F4B)", marginTop: 2 }}>{tile.sub}</div> : null}
          {tile.note ? <div style={{ fontSize: 11, color: "var(--t5E6472, #5E6472)", marginTop: 4 }}>{tile.note}</div> : null}
        </div>
      ))}
    </section>
  );
}

// ── "This boiler doesn't report …" ──

// Per ID that backs a card: the wording for "no" and for "zero".
const MISSING = [
  [17, "flame size", "flame size (always 0%)"],
  [26, "hot water temperature", "hot water temperature (always 0)"],
  [18, "water pressure", "water pressure"],
  [25, "the temperature of the water going out", "the temperature of the water going out"],
  [28, "the temperature of the water coming back", "the temperature of the water coming back"],
];

export function BoilerMissing({ model }) {
  const items = [];
  for (const [id, no, zero] of MISSING) {
    const c = capability(model, id);
    if (c === "no") items.push(t(no));
    else if (c === "zero") items.push(t(zero));
  }
  if (!items.length) return null;
  const list = items.length > 1 ? t("{list} and {last}", { list: items.slice(0, -1).join(", "), last: items[items.length - 1] }) : items[0];
  const sentence = `${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
  return (
    <section style={{ margin: "12px 16px 0", padding: "14px 16px", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 20 }}>
      <h2 style={sectionTitle}>{t("This boiler doesn't report")}</h2>
      <p style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--t3A3F4B, #3A3F4B)" }}>
        {sentence} {t("See the boiler's display.")}
      </p>
    </section>
  );
}

// ── technical details: every ID the server reads ──

const IDS = [
  [0, "Status flags"],
  [1, "Heating water asked"],
  [17, "Modulation (flame size)"],
  [18, "Water pressure"],
  [19, "Hot water flow"],
  [25, "Water going out"],
  [26, "Hot water temperature"],
  [27, "Outside sensor"],
  [28, "Water coming back"],
  [34, "Heat exchanger temperature"],
  [56, "Hot water setpoint"],
  [125, "OpenTherm version"],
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

function formatId(id, raw) {
  if (id === 0) return flagsText(raw);
  const v = f88(raw);
  if (id === 17) return `${Math.round(v)} %`;
  if (id === 18) return `${v.toFixed(1)} bar`;
  if (id === 19) return `${v.toFixed(1)} l/min`;
  if (id === 125) return v.toFixed(1);
  return `${v.toFixed(1)} °C`;
}

function detail(model, id) {
  const c = capability(model, id);
  if (c === "no") return { text: t("not supported"), muted: true };
  if (c === "zero") return { text: t("always 0 (not meaningful)"), muted: true };
  const raw = model[`ot${id}`];
  const real = raw !== null && raw !== undefined && raw !== DEAD;
  // Before enough polls, only a non-zero reading is surely real.
  if (!real || (c === "unknown" && raw === 0)) return { text: t("waiting for data"), muted: true };
  return { text: formatId(id, raw), muted: false };
}

export function BoilerDetails({ model }) {
  // Closed by default; your choice is remembered on this device.
  const [open, setOpenState] = useState(() => {
    try {
      return localStorage.getItem("ts.v3.boilerDetails") === "open";
    } catch {
      return false;
    }
  });
  const setOpen = (update) =>
    setOpenState((o) => {
      const next = typeof update === "function" ? update(o) : update;
      try {
        localStorage.setItem("ts.v3.boilerDetails", next ? "open" : "closed");
      } catch {
        /* private mode: just for this visit */
      }
      return next;
    });
  return (
    <section style={{ margin: "12px 16px 0", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 20 }}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="boiler-details"
        onClick={() => setOpen((o) => !o)}
        style={{
          width: "100%",
          height: 52,
          padding: "0 16px",
          border: "none",
          borderRadius: 20,
          background: "transparent",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: 14,
          fontWeight: 600,
          color: "var(--t17181C, #17181C)",
        }}
      >
        <span>{t("Technical details (OpenTherm)")}</span>
        <span style={{ color: "var(--t5E6472, #5E6472)" }}>{open ? t("Hide") : t("Show")}</span>
      </button>
      {open ? (
        <div id="boiler-details" style={{ padding: "0 16px 10px" }}>
          {IDS.map(([id, name]) => {
            const d = detail(model, id);
            return (
              <div
                key={id}
                style={{ minHeight: 30, display: "flex", alignItems: "center", gap: 10, fontSize: 12, borderTop: "1px solid var(--lECEEF3, #ECEEF3)" }}
              >
                <span style={{ width: 48, flexShrink: 0, color: "var(--t5E6472, #5E6472)" }}>{t("ID {id}", { id })}</span>
                <span style={{ flex: 1 }}>{t(name)}</span>
                <span style={d.muted ? { color: "var(--t5E6472, #5E6472)" } : { fontWeight: 600 }}>{d.text}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
