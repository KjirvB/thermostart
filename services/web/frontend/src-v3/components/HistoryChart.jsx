// The History chart: room temperature as a line, the target as a step area,
// y labels, the axis below, and a scrub line with a tooltip (mouse, touch,
// or the arrow keys when focused). Gaps (null buckets) break the lines.
//
// The SVG is drawn in pixels of its own width (measured), so text is never
// stretched; 180 px high as in the design (plot from y 10 to 170).
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "../../src/lib/i18n.js";
import { axisTicks, tipText } from "../../src/lib/history.js";

const H = 180;
const TOP = 10;
const BOTTOM = 170;
const STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 10, 20];

const f = (n) => n.toFixed(1);

// Element width, kept current. Falls back to the design's 330 px.
function useWidth(ref) {
  const [width, setWidth] = useState(330);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => setWidth(Math.max(120, Math.round(el.clientWidth)) || 330);
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

// Three equal steps that hold the room and the target. A target far below
// the room (frost, an init message) doesn't stretch the scale; it is drawn
// at the bottom edge instead.
function yScale(points) {
  const rooms = points.map((p) => p.room).filter((v) => v !== null);
  if (!rooms.length) return { base: 15, step: 1.5 };
  const roomLow = Math.min(...rooms);
  let lo = roomLow;
  let hi = Math.max(...rooms);
  for (const p of points) {
    if (p.target === null) continue;
    hi = Math.max(hi, p.target);
    if (p.target >= roomLow - 2) lo = Math.min(lo, p.target);
  }
  for (const step of STEPS) {
    const base = Math.floor((lo - 0.2) / step) * step;
    if (base + 3 * step >= hi + 0.2) return { base, step };
  }
  return { base: Math.floor(lo), step: Math.ceil((hi - lo + 1) / 3) };
}

function geometry(series, width) {
  const { start, end, points } = series;
  const span = Math.max(1, end - start);
  const x = (ts) => ((ts - start) / span) * width;
  const { base, step } = yScale(points);
  const y = (v) => Math.min(BOTTOM, Math.max(0, BOTTOM - ((v - base) / (3 * step)) * (BOTTOM - TOP)));
  const mid = (p) => x((p.t0 + p.t1) / 2);

  // Room: through the middle of each bucket.
  const runs = [];
  let run = null;
  for (const p of points) {
    if (p.room === null) {
      run = null;
      continue;
    }
    if (!run) {
      run = [];
      runs.push(run);
    }
    run.push(`${f(mid(p))} ${f(y(p.room))}`);
  }
  const room = runs.map((r) => `M${r.join(" L")}${r.length === 1 ? " l0.1 0" : ""}`).join(" ");

  // Target: a step per bucket; equal neighbours merge into one step.
  const steps = []; // runs of [{x0, x1, y}], broken at gaps
  let stepRun = null;
  for (const p of points) {
    if (p.target === null) {
      stepRun = null;
      continue;
    }
    const yy = f(y(p.target));
    if (stepRun && stepRun[stepRun.length - 1].y === yy) {
      stepRun[stepRun.length - 1].x1 = x(p.t1);
      continue;
    }
    if (!stepRun) {
      stepRun = [];
      steps.push(stepRun);
    }
    stepRun.push({ x0: x(p.t0), x1: x(p.t1), y: yy });
  }
  const tread = (s) => s.map((st) => `V${st.y} H${f(st.x1)}`).join(" ");
  const line = steps.map((s) => `M${f(s[0].x0)} ${s[0].y} H${f(s[0].x1)} ${tread(s.slice(1))}`).join(" ");
  const area = steps.map((s) => `M${f(s[0].x0)} ${BOTTOM} ${tread(s)} V${BOTTOM} Z`).join(" ");

  const grid = [0, 1, 2, 3].map((k) => ({
    y: BOTTOM - (k * (BOTTOM - TOP)) / 3,
    label: k ? `${Number((base + k * step).toFixed(1))}°` : null,
  }));
  return { room, line, area, grid, x: (i) => mid(points[i]) };
}

function tickStyle(frac) {
  const pct = `${(frac * 100).toFixed(1)}%`;
  if (frac <= 0) return { left: 0 };
  if (frac >= 1) return { right: 0 };
  if (frac < 0.06) return { left: pct };
  if (frac > 0.94) return { left: pct, transform: "translateX(-100%)" };
  return { left: pct, transform: "translateX(-50%)" };
}

// series: from toSeries(); label: text alternative; dim: an older range
// shown while the chosen one loads.
export default function HistoryChart({ series, timeZone, label, dim }) {
  const boxRef = useRef(null);
  const width = useWidth(boxRef);
  const [index, setIndex] = useState(null);
  const [byKey, setByKey] = useState(false);
  const geo = useMemo(() => geometry(series, width), [series, width]);
  const ticks = useMemo(() => axisTicks(series, timeZone), [series, timeZone]);
  const n = series.points.length;

  useEffect(() => setIndex(null), [series]);

  const pick = (clientX) => {
    const el = boxRef.current;
    if (!el || !n) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const ts = series.start + frac * (series.end - series.start);
    setByKey(false);
    setIndex(Math.min(n - 1, Math.max(0, Math.floor((ts - series.start) / series.bucket))));
  };

  const onKeyDown = (e) => {
    const moves = {
      ArrowLeft: (i) => (i === null ? n - 1 : Math.max(0, i - 1)),
      ArrowRight: (i) => (i === null ? n - 1 : Math.min(n - 1, i + 1)),
      Home: () => 0,
      End: () => n - 1,
    };
    if (e.key === "Escape") {
      setIndex(null);
      return;
    }
    const move = moves[e.key];
    if (!move || !n) return;
    e.preventDefault();
    setByKey(true);
    setIndex((i) => move(i));
  };

  const hx = index === null ? null : geo.x(index);
  const tip = index === null ? "" : tipText(series, series.points[index], timeZone);

  return (
    <>
      <div
        ref={boxRef}
        tabIndex={0}
        role="group"
        aria-label={t("Temperature chart. Use the arrow keys to read the values.")}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerLeave={(e) => e.pointerType === "mouse" && setIndex(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setIndex(null)}
        style={{ position: "relative", marginTop: 10, height: H, touchAction: "pan-y", borderRadius: 8 }}
      >
        <svg
          width="100%"
          height={H}
          viewBox={`0 0 ${width} ${H}`}
          role="img"
          aria-label={label}
          style={{ display: "block", opacity: dim ? 0.5 : 1, transition: "opacity 0.15s" }}
        >
          <g style={{ stroke: "var(--ssECEEF3, #ECEEF3)" }} strokeWidth="1">
            {geo.grid.map((g) => (
              <line key={g.y} x1="0" y1={f(g.y)} x2={width} y2={f(g.y)} />
            ))}
          </g>
          <path d={geo.area} style={{ fill: "var(--sfFFE1CC, #FFE1CC)" }} />
          <path d={geo.line} fill="none" stroke="#FF9A5C" strokeWidth="2.5" strokeLinejoin="round" />
          <path
            d={geo.room}
            fill="none"
            style={{ stroke: "var(--ss17181C, #17181C)" }}
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <line
            x1={width - 0.5}
            y1={TOP}
            x2={width - 0.5}
            y2={BOTTOM}
            style={{ stroke: "var(--ss5E6472, #5E6472)" }}
            strokeWidth="1"
            strokeDasharray="2 3"
          />
          {hx !== null ? (
            <line
              x1={f(hx)}
              y1={TOP}
              x2={f(hx)}
              y2={BOTTOM}
              style={{ stroke: "var(--ss17181C, #17181C)" }}
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          ) : null}
          <g fontFamily="Inter, sans-serif" fontSize="10" style={{ fill: "var(--sf5E6472, #5E6472)" }}>
            {geo.grid
              .filter((g) => g.label)
              .map((g) => (
                <text key={g.label} x="2" y={f(g.y + 12)}>
                  {g.label}
                </text>
              ))}
          </g>
        </svg>
        {hx !== null ? (
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              top: 6,
              left: hx,
              transform: `translateX(-${((hx / width) * 100).toFixed(1)}%)`,
              padding: "6px 10px",
              borderRadius: 10,
              background: "var(--b17181C, #17181C)",
              color: "#FFFFFF",
              fontSize: 12,
              lineHeight: 1.4,
              whiteSpace: "nowrap",
              pointerEvents: "none",
            }}
          >
            {tip}
          </div>
        ) : null}
        <span className="ts-sr" aria-live="polite">
          {byKey ? tip : ""}
        </span>
      </div>
      <div
        aria-hidden="true"
        style={{ position: "relative", marginTop: 6, height: 14, fontSize: 11, color: "var(--t5E6472, #5E6472)" }}
      >
        {ticks.map((tick) => (
          <span key={`${tick.label}-${tick.frac}`} style={{ position: "absolute", whiteSpace: "nowrap", ...tickStyle(tick.frac) }}>
            {tick.label}
          </span>
        ))}
      </div>
    </>
  );
}
