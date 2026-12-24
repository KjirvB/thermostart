// Room temperature against the target: the data (useHistory) and the chart.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { degC, hhmm } from "../lib/format.js";
import { averageHeadline, axisTicks, bucketTime, dayFacts, hasRoomData, periodRows, summarize, toSeries } from "../lib/history.js";
import { t } from "../lib/i18n.js";
import { localFromEpoch } from "../lib/schedule.js";
import { useStore } from "../store.jsx";
import { Segmented } from "./ui.jsx";

export const RANGES = ["24h", "7d", "30d"];

// The history query is heavy for the server, so answers are kept while the app
// is open and shared by Home and History. Seconds before a new request:
const MAX_AGE = { "24h": 300, "7d": 1800, "30d": 3600 };
const cache = {}; // range -> { series, moments, at }
const nowS = () => Date.now() / 1000;

async function fetchRange(range) {
  const [data, moments] = await Promise.all([
    api.history(range),
    // Extra: without it the headline falls back to the average.
    range === "24h" ? api.moments().catch(() => null) : null,
  ]);
  cache[range] = { series: toSeries(data, nowS()), moments, at: nowS() };
}

// { state: "chart" | "loading" | "empty" | "error" | "off", series, dim,
//   lead, headline, rows, summary, retry }
export function useHistory(range) {
  const { model, now } = useStore();
  const timeZone = model.location?.timezone;
  const off = !model.log_opentherm;
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState(null);
  const lastShown = useRef(range);

  const load = useCallback((r) => {
    setFailed(null);
    let current = true;
    fetchRange(r)
      .catch(() => current && setFailed(r))
      .finally(() => current && setVersion((v) => v + 1));
    return () => {
      current = false;
    };
  }, []);

  const minute = Math.floor(now / 60000);
  useEffect(() => {
    const kept = cache[range];
    if (off || (kept && (nowS() - kept.at < MAX_AGE[range] || document.visibilityState !== "visible"))) return undefined;
    return load(range);
  }, [range, off, minute, load]);

  const own = cache[range];
  if (own) lastShown.current = range;
  // While a range loads for the first time, the previous one stays, dimmed.
  const entry = own || (failed === range ? null : cache[lastShown.current]);

  const facts = useMemo(() => {
    if (!entry || !hasRoomData(entry.series)) return null;
    const summary = summarize(entry.series, timeZone);
    if (entry.series.range === "24h") return { summary, ...dayFacts(summary, entry.moments, timeZone) };
    const headline = averageHeadline(summary);
    return { summary, lead: headline, headline, rows: periodRows(entry.series, summary, timeZone) };
  }, [entry, timeZone, model.locale]); // eslint-disable-line react-hooks/exhaustive-deps

  let state = "loading";
  if (off) state = "off";
  else if (facts) state = "chart";
  else if (own) state = "empty";
  else if (failed === range) state = "error";
  return { state, series: entry?.series, dim: !own, retry: () => load(range), version, ...facts };
}

export const RangePicker = ({ value, onChange, className }) => (
  <Segmented label={t("Period")} className={className} value={value} onChange={onChange} options={RANGES.map((r) => ({ value: r, label: r }))} />
);

// ── drawing ──

const STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 10, 20];

// Three equal steps that hold the room and the target. A target far below the
// room (frost) doesn't stretch the scale; it is drawn at the bottom instead.
function scale(points) {
  const rooms = points.map((p) => p.room).filter((v) => v !== null);
  const roomLow = Math.min(...rooms);
  let low = roomLow;
  let high = Math.max(...rooms);
  for (const { target } of points) {
    if (target === null) continue;
    high = Math.max(high, target);
    if (target >= roomLow - 2) low = Math.min(low, target);
  }
  for (const step of STEPS) {
    const base = Math.floor((low - 0.2) / step) * step;
    if (base + 3 * step >= high + 0.2) return { base, step };
  }
  return { base: Math.floor(low), step: Math.ceil((high - low + 1) / 3) };
}

// Drawn on 1000 x 1000 and stretched to the box; percentages place the rest.
// A gap in the data breaks the lines.
function draw({ points, start, end }) {
  const { base, step } = scale(points);
  const x = (s) => ((s - start) / Math.max(1, end - start)) * 1000;
  const y = (v) => Math.min(1000, Math.max(0, 1000 - ((v - base) / (3 * step)) * 1000));
  let room = "";
  let line = "";
  let area = "";
  points.forEach((p, i) => {
    const before = points[i - 1];
    if (p.room !== null) {
      const joined = before && before.room !== null;
      room += `${joined ? "L" : "M"}${x((p.t0 + p.t1) / 2).toFixed(1)} ${y(p.room).toFixed(1)}`;
    }
    if (p.target !== null) {
      const joined = before && before.target !== null;
      const [x0, x1, top] = [x(p.t0).toFixed(1), x(p.t1).toFixed(1), y(p.target).toFixed(1)];
      line += joined ? `V${top}H${x1}` : `M${x0} ${top}H${x1}`;
      area += `M${x0} 1000V${top}H${x1}V1000Z`;
    }
  });
  const grid = [3, 2, 1, 0].map((k) => ({ top: (1 - k / 3) * 100, label: `${Number((base + k * step).toFixed(1))}°` }));
  return { room, line, area, grid, left: (p) => x((p.t0 + p.t1) / 2) / 10, top: (v) => y(v) / 10 };
}

// 24 hours: 00, 06, 12 and 18 o'clock. Longer: days (lib/history.js).
function ticksOf(series, timeZone) {
  if (series.range !== "24h") return axisTicks(series, timeZone);
  const { start, end } = series;
  const local = localFromEpoch(start, timeZone) / 1000;
  const out = [];
  for (let s = Math.ceil(local / 21600) * 21600; s - local <= end - start; s += 21600) {
    out.push({ label: hhmm(s * 1000).slice(0, 2), frac: (s - local) / (end - start) });
  }
  return out;
}

export function Chart({ history, height }) {
  const { state, series, dim, retry } = history;
  const { model } = useStore();
  const timeZone = model.location?.timezone;
  const [picked, setPicked] = useState(null);
  const [byKey, setByKey] = useState(false);
  const shown = state === "chart" ? series : null;
  const drawing = useMemo(() => shown && draw(shown), [shown]);
  const ticks = useMemo(() => (shown ? ticksOf(shown, timeZone) : []), [shown, timeZone]);
  useEffect(() => setPicked(null), [shown]);

  if (!shown) {
    return (
      <div className="chart-state" style={{ height: height + 24 }} role={state === "error" ? "alert" : "status"}>
        {state === "loading" ? t("Loading…") : null}
        {state === "empty" ? t("Nothing saved for this period yet.") : null}
        {state === "off" ? (
          <>
            {t("Saving thermostat messages is off.")}
            <a className="btn" href="#/settings/device">
              {t("Open Settings")}
            </a>
          </>
        ) : null}
        {state === "error" ? (
          <>
            {t("Couldn't load the temperatures")}
            <button type="button" className="btn" onClick={retry}>
              {t("Try again")}
            </button>
          </>
        ) : null}
      </div>
    );
  }

  const n = shown.points.length;
  const pick = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * (shown.end - shown.start);
    setByKey(false);
    setPicked(Math.min(n - 1, Math.max(0, Math.floor(at / shown.bucket))));
  };
  const key = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (e.key === "Escape") setPicked(null);
    if (!step) return;
    e.preventDefault();
    setByKey(true);
    setPicked((i) => (i === null ? n - 1 : Math.min(n - 1, Math.max(0, i + step))));
  };

  const p = picked === null ? null : shown.points[picked];
  const left = p ? drawing.left(p) : 0;
  const tip = p
    ? [
        bucketTime(shown.range, localFromEpoch(p.t0, timeZone)),
        t("room {v}", { v: degC(p.room) }),
        t("target {v}", { v: degC(p.target) }),
      ]
    : [];

  return (
    <div className="chart" style={{ height: height + 24, opacity: dim ? 0.5 : 1 }}>
      {drawing.grid.map((g) => (
        <span key={g.label} className="axis" aria-hidden="true" style={{ left: 0, top: (g.top / 100) * height - 7 }}>
          {g.label}
        </span>
      ))}
      <div
        className="plot"
        style={{ height }}
        tabIndex={0}
        role="group"
        aria-label={t("Temperature chart. Use the arrow keys to read the values.")}
        onPointerDown={pick}
        onPointerMove={pick}
        onPointerLeave={() => setPicked(null)}
        onBlur={() => setPicked(null)}
        onKeyDown={key}
      >
        {drawing.grid.map((g) => (
          <span key={g.label} className="gridline" aria-hidden="true" style={{ top: `${g.top}%` }} />
        ))}
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          <path d={drawing.area} fill="var(--ember)" fillOpacity="0.13" shapeRendering="crispEdges" />
          <path d={drawing.line} fill="none" stroke="var(--ember)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          <path
            d={drawing.room}
            fill="none"
            stroke="var(--ink-1)"
            strokeWidth="1.5"
            strokeDasharray="3 3"
            strokeOpacity="0.7"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {p ? (
          <>
            <span className="scrub" aria-hidden="true" style={{ left: `${left}%` }} />
            {p.target !== null ? <span className="point" style={{ left: `${left}%`, top: `${drawing.top(p.target)}%`, background: "var(--ember)" }} /> : null}
            {p.room !== null ? <span className="point" style={{ left: `${left}%`, top: `${drawing.top(p.room)}%`, background: "var(--ink-0)" }} /> : null}
            <div className="tip" aria-hidden="true" style={{ left: `${left}%`, transform: `translateX(-${left}%)` }}>
              {tip.map((text) => (
                <div key={text}>{text}</div>
              ))}
            </div>
          </>
        ) : null}
        <span className="sr" aria-live="polite">
          {byKey ? tip.join(", ") : ""}
        </span>
      </div>
      <div aria-hidden="true" style={{ position: "absolute", left: 32, right: 0, bottom: 0, height: 14 }}>
        {ticks.map((x) => (
          <span key={`${x.label}${x.frac}`} className="axis" style={{ left: `${x.frac * 100}%`, transform: `translateX(-${x.frac > 0.94 ? 100 : 50}%)` }}>
            {x.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export const Legend = () => (
  <div className="legend" aria-hidden="true">
    <span>
      <svg width="15" height="2" viewBox="0 0 15 2">
        <path d="M0 1H15" stroke="var(--ink-1)" strokeWidth="1.5" strokeDasharray="3 3" />
      </svg>
      {t("room")}
    </span>
    <span>
      <i
        style={{
          width: 14,
          height: 9,
          borderTop: "2px solid var(--ember)",
          background: "color-mix(in oklch, var(--ember) 16%, transparent)",
        }}
      />
      {t("target")}
    </span>
  </div>
);
