import { useEffect, useMemo, useRef, useState } from "react";
import { Dial } from "./Dial.jsx";
import { DayClock, RibbonEditor, BlockEditDialog } from "./Schedule.jsx";
import { PROGRAMS, slotToHHMM, nowDayIdx, nowSlot } from "../constants.js";
import {
  SRC_MANUAL, SRC_PAUSE, SRC_SERVER, SRC_STD_WEEK, SRC_EXCEPTION,
  PAUSE_SETPOINT_MIN, PAUSE_SETPOINT_MAX,
  excArrToDate, getCurrentMode, getTodayExceptionSegments,
} from "../store.js";
import { downloadFirmware, fetchHistory } from "../api.js";

// ── History graph ──

function buildXTicks(range, startTs, bucketSeconds, pointCount, locale) {
  const totalSeconds = bucketSeconds * pointCount;
  const endTs = startTs + totalSeconds;
  const fracFor = (ts) => (ts - startTs) / totalSeconds;
  const loc = locale || "en-GB";
  const startDate = new Date(startTs * 1000);
  const ticks = [];

  if (range === "24h") {
    // Step by 6h in local time, anchored to the next 6h-aligned local hour.
    const startHourFractional = startDate.getHours() + startDate.getMinutes() / 60 + startDate.getSeconds() / 3600;
    const alignedHour = Math.ceil(startHourFractional / 6) * 6;
    const d = new Date(startDate);
    d.setHours(alignedHour, 0, 0, 0);
    while (d.getTime() / 1000 <= endTs) {
      const frac = fracFor(d.getTime() / 1000);
      if (frac >= 0 && frac <= 1) ticks.push({ frac, label: String(d.getHours()).padStart(2, "0") });
      d.setHours(d.getHours() + 6);
    }
    return ticks;
  }

  if (range === "7d") {
    const fmt = new Intl.DateTimeFormat(loc, { weekday: "short" });
    // Step by 1 day in local time, starting at the first local-midnight at or after start.
    const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    if (d.getTime() / 1000 < startTs) d.setDate(d.getDate() + 1);
    while (d.getTime() / 1000 <= endTs) {
      const frac = fracFor(d.getTime() / 1000);
      if (frac >= 0 && frac <= 1) ticks.push({ frac, label: fmt.format(d) });
      d.setDate(d.getDate() + 1);
    }
    return ticks;
  }

  // 30d: step by 7 days in local time, starting at the first local-midnight at or after start.
  const fmt = new Intl.DateTimeFormat(loc, { day: "numeric", month: "short" });
  const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  if (d.getTime() / 1000 < startTs) d.setDate(d.getDate() + 1);
  while (d.getTime() / 1000 <= endTs) {
    const frac = fracFor(d.getTime() / 1000);
    if (frac >= 0 && frac <= 1) ticks.push({ frac, label: fmt.format(d) });
    d.setDate(d.getDate() + 7);
  }
  return ticks;
}

function HistoryGraph({ data, range, locale, height = 180 }) {
  const wrapRef = useRef(null);
  const [w, setW] = useState(800);
  const [hover, setHover] = useState(null);
  useEffect(() => {
    if (!wrapRef.current) return;
    const ro = new ResizeObserver(([entry]) => {
      const cw = Math.max(200, Math.round(entry.contentRect.width));
      setW(cw);
    });
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);

  const h = height, pad = { l: 30, r: 14, t: 14, b: 22 };
  const ihw = w - pad.l - pad.r;
  const ihh = h - pad.t - pad.b;

  const N = data.target.length;
  const present = [...data.target, ...data.room].filter((v) => v != null);
  const min = (present.length ? Math.min(...present) : 15) - 1;
  const max = (present.length ? Math.max(...present) : 22) + 1;
  const yRange = max - min || 1;

  const xAt = (i) => pad.l + (N <= 1 ? 0 : (i / (N - 1)) * ihw);
  const yAt = (v) => pad.t + (1 - (v - min) / yRange) * ihh;

  const onPointerMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xLocal = e.clientX - rect.left;
    const frac = (xLocal - pad.l) / ihw;
    if (frac < -0.02 || frac > 1.02 || N <= 1) { setHover(null); return; }
    const idx = Math.max(0, Math.min(N - 1, Math.round(frac * (N - 1))));
    setHover({ idx });
  };

  const formatBucketTime = (idx) => {
    const ts = data.start_ts + idx * data.bucket_seconds;
    const d = new Date(ts * 1000);
    const loc = locale || "en-GB";
    if (range === "24h") return new Intl.DateTimeFormat(loc, { hour: "2-digit", minute: "2-digit" }).format(d);
    if (range === "7d") return new Intl.DateTimeFormat(loc, { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(d);
    return new Intl.DateTimeFormat(loc, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(d);
  };

  const pathFor = (arr) => {
    let d = "", penDown = false;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (v == null) { penDown = false; continue; }
      d += penDown ? ` L ${xAt(i)} ${yAt(v)}` : `${d ? " " : ""}M ${xAt(i)} ${yAt(v)}`;
      penDown = true;
    }
    return d;
  };

  const fillFor = (arr) => {
    let d = "", segStart = -1;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (v == null) {
        if (segStart >= 0) {
          d += ` L ${xAt(i - 1)} ${pad.t + ihh} L ${xAt(segStart)} ${pad.t + ihh} Z`;
          segStart = -1;
        }
        continue;
      }
      if (segStart < 0) {
        d += `${d ? " " : ""}M ${xAt(i)} ${yAt(v)}`;
        segStart = i;
      } else {
        d += ` L ${xAt(i)} ${yAt(v)}`;
      }
    }
    if (segStart >= 0) {
      d += ` L ${xAt(arr.length - 1)} ${pad.t + ihh} L ${xAt(segStart)} ${pad.t + ihh} Z`;
    }
    return d;
  };

  const yTicks = [];
  for (let v = Math.ceil(min); v <= Math.floor(max); v++) {
    if (Math.floor(max) - Math.ceil(min) > 6 && v % 2 !== 0) continue;
    yTicks.push(v);
  }

  const xTicks = buildXTicks(range, data.start_ts, data.bucket_seconds, N, locale);

  const hoverTarget = hover != null ? data.target[hover.idx] : null;
  const hoverRoom = hover != null ? data.room[hover.idx] : null;
  const tipFlip = hover != null && xAt(hover.idx) > w * 0.7;

  return (
    <div ref={wrapRef} style={{ width: "100%", position: "relative" }}>
      <svg
        className="history"
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="histFillTarget" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ember)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--ember)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {yTicks.map((v) => (
          <g key={v}>
            <line className="grid-line" x1={pad.l} y1={yAt(v)} x2={w - pad.r} y2={yAt(v)} />
            <text className="axis" x={pad.l - 6} y={yAt(v) + 3} textAnchor="end">{v}°</text>
          </g>
        ))}
        {xTicks.map((tk, i) => (
          <text key={i} className="axis" x={pad.l + tk.frac * ihw} y={height - 4} textAnchor="middle">{tk.label}</text>
        ))}
        <path d={fillFor(data.target)} fill="url(#histFillTarget)" />
        <path d={pathFor(data.target)} fill="none" stroke="var(--ember)" strokeWidth="1.8" />
        <path d={pathFor(data.room)} fill="none" stroke="var(--ink-1)" strokeWidth="1.5" strokeDasharray="3 3" opacity="0.7" />
        {hover && (
          <g pointerEvents="none">
            <line x1={xAt(hover.idx)} y1={pad.t} x2={xAt(hover.idx)} y2={pad.t + ihh}
                  stroke="var(--ink-3)" strokeWidth="1" strokeDasharray="2 3" opacity="0.8" />
            {hoverTarget != null && (
              <circle cx={xAt(hover.idx)} cy={yAt(hoverTarget)} r="3" fill="var(--ember)" />
            )}
            {hoverRoom != null && (
              <circle cx={xAt(hover.idx)} cy={yAt(hoverRoom)} r="3" fill="var(--ink-1)" opacity="0.8" />
            )}
          </g>
        )}
      </svg>
      {hover && (
        <div style={{
          position: "absolute",
          top: 8,
          ...(tipFlip ? { right: w - xAt(hover.idx) + 10 } : { left: xAt(hover.idx) + 10 }),
          background: "var(--paper, #fff)",
          border: "1px solid var(--line)",
          borderRadius: 4,
          padding: "6px 8px",
          fontFamily: "var(--font-mono)",
          fontSize: 11,
          color: "var(--ink-1)",
          letterSpacing: "0.04em",
          pointerEvents: "none",
          whiteSpace: "nowrap",
          boxShadow: "0 1px 4px rgba(0,0,0,0.08)",
          lineHeight: 1.5,
        }}>
          <div style={{ color: "var(--ink-2)", marginBottom: 2 }}>{formatBucketTime(hover.idx)}</div>
          <div>
            <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, background: "var(--ember)", marginRight: 6, verticalAlign: "middle" }} />
            {hoverTarget != null ? hoverTarget.toFixed(1) + "°" : "—"}
          </div>
          <div>
            <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, background: "var(--ink-1)", marginRight: 6, opacity: 0.7, verticalAlign: "middle" }} />
            {hoverRoom != null ? hoverRoom.toFixed(1) + "°" : "—"}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Program Defaults ──

const IcoDroplet = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 2c2 2.5 3 4.4 3 6a3 3 0 11-6 0c0-1.6 1-3.5 3-6z" />
  </svg>
);

const IcoPot = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 2v3M8 2v3M11 2v3M3.5 6h9l-.6 7a1.5 1.5 0 01-1.5 1.4H5.6A1.5 1.5 0 014.1 13L3.5 6z" />
  </svg>
);

function ProgramDefaults({ state, actions, t }) {
  const showDhw = state.oo === 1 && (state.fw >= 20140825 || state.hw === 3);
  const programs = Object.values(PROGRAMS).filter((p) => p.key !== "pause");
  const pause = PROGRAMS.pause;
  const rowCls = "pgm-row" + (showDhw ? " pgm-has-dhw" : "");

  // Hot-water mode for one program: energy saving (0) or keep hot water ready (1).
  function DhwSeg({ k }) {
    const dhwOn = state.dhwPrograms[k] === 1;
    return (
      <div className="pgm-dhw">
        <div className="seg dhw-seg">
          <button className={!dhwOn ? "on" : ""}
                  onClick={() => actions.setDhwPrograms({ ...state.dhwPrograms, [k]: 0 })}>
            <span className="pgm-btn-inner"><IcoDroplet />{t("schedule.dhw.saving")}</span>
          </button>
          <button className={dhwOn ? "on" : ""}
                  onClick={() => actions.setDhwPrograms({ ...state.dhwPrograms, [k]: 1 })}>
            <span className="pgm-btn-inner"><IcoPot />{t("schedule.dhw.maintain")}</span>
          </button>
        </div>
      </div>
    );
  }

  function PgmRow({ p }) {
    const tenths = state.predefinedTemperatures[p.key] ?? p.temp;
    const bump = (d) => actions.setPredefinedTemperature(p.key, Math.max(50, Math.min(300, tenths + d)));

    return (
      <div className={rowCls}>
        <div className="pgm-name">
          <span className="sw" style={{ background: p.color }}></span>
          {t(p.tk)}
        </div>
        <div className="pgm-temp">
          <div className="stepper">
            <button onClick={() => bump(-5)}>−</button>
            <span className="v">{(tenths / 10).toFixed(1)}°</span>
            <button onClick={() => bump(+5)}>+</button>
          </div>
        </div>
        {showDhw && <DhwSeg k={p.key} />}
      </div>
    );
  }

  const pauseTenths = state.predefinedTemperatures[pause.key] ?? pause.temp;
  const bumpPause = (d) => actions.setPredefinedTemperature(pause.key, Math.max(50, Math.min(300, pauseTenths + d)));

  return (
    <div>
      <div className="section-h">
        <h2>{t("schedule.programs.heading")} <em>{t("schedule.programs.heading_em")}</em></h2>
        <span className="right">{t("schedule.programs.subtitle")}</span>
      </div>
      <div className="card">
        <div className="pgm-table">
          {programs.map((p) => <PgmRow key={p.key} p={p} />)}
        </div>

        <div className="pgm-base">
          <div className={"pgm-base-row" + (showDhw ? " pgm-has-dhw" : "")}>
            <div className="pgm-name">
              <span className="sw" style={{ background: pause.color }}></span>
              {t(pause.tk)}
            </div>
            <div className="pgm-temp">
              <div className="stepper">
                <button onClick={() => bumpPause(-5)}>−</button>
                <span className="v">{(pauseTenths / 10).toFixed(1)}°</span>
                <button onClick={() => bumpPause(+5)}>+</button>
              </div>
            </div>
            {showDhw && <DhwSeg k={pause.key} />}
          </div>
          <p className="pgm-base-note">{t("schedule.base_temp.note")}</p>
        </div>

        {showDhw && (
          <div className="pgm-foot">
            <p><strong><IcoDroplet />{t("schedule.dhw.saving")}</strong> — {t("schedule.dhw.note.saving")}</p>
            <p><strong><IcoPot />{t("schedule.dhw.maintain")}</strong> — {t("schedule.dhw.note.maintain")}</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Overview ──

export function Overview({ state, actions, t, onGoSchedule, onGoExceptions }) {
  const today = nowDayIdx();
  const slot = nowSlot();
  const todayBlocks = state.week[today] || [];
  const now = new Date();
  const mode = getCurrentMode(state, now);
  const todayExceptionSegments = useMemo(
    () => getTodayExceptionSegments(state.exceptions, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.exceptions, today, slot]
  );
  const paused = mode.kind === "pause";
  const manual = mode.kind === "manual";
  const isException = mode.kind === "exception";
  const [dragTarget, setDragTarget] = useState(null);

  // Pill swatch + label
  const pillColor = paused
    ? "var(--ink-2)"
    : manual
      ? "var(--ink-2)"
      : isException
        ? (PROGRAMS[mode.pgm] || PROGRAMS.home).color
        : (PROGRAMS[mode.pgm] || PROGRAMS.home).color;
  const pillLabel = paused
    ? t("overview.mode.paused")
    : manual
      ? t("overview.mode.manual")
      : isException
        ? t((PROGRAMS[mode.pgm] || PROGRAMS.home).tk)
        : t((PROGRAMS[mode.pgm] || PROGRAMS.home).tk);

  const [range, setRange] = useState("24h");
  const [history, setHistory] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(false);
    fetchHistory(range)
      .then((d) => { if (!cancelled) { setHistory(d); setHistoryLoading(false); } })
      .catch(() => { if (!cancelled) { setHistory(null); setHistoryError(true); setHistoryLoading(false); } });
    return () => { cancelled = true; };
  }, [range, state.reconnectEpoch]);

  const historyEmpty = history && history.target.every((v) => v == null) && history.room.every((v) => v == null);

  return (
    <div>
      <div className="head">
        <div className="eyebrow">{new Date().toLocaleString(state.locale || "en-GB", { weekday: "long", day: "numeric", month: "long" })}</div>
        <h1>{t("overview.heading")} <em>{state.roomC.toFixed(1)}°</em></h1>
      </div>

      <div className="hero">
        <div className="context-line">
          <span className="pill">
            <span className="sw" style={{ background: pillColor }}></span>
            {pillLabel}
            {isException && (
              <em style={{ marginLeft: 6, fontStyle: "normal", fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--ink-3)" }}>
                · {t("overview.mode.exception_badge")}
              </em>
            )}
          </span>
          {isException && (
            <span>{t("overview.exception.until")} <strong style={{ color: "var(--ink-1)" }}>{mode.untilHHMM}</strong></span>
          )}
          {(paused || manual) && mode.exception && (
            <span style={{ color: "var(--ink-3)" }}>
              {t("overview.exception.overridden", { until: mode.untilHHMM })}
            </span>
          )}
          {mode.kind === "schedule" && mode.nextStartHHMM && (
            <span>{t("overview.next_at")} <strong style={{ color: "var(--ink-1)" }}>{mode.nextStartHHMM}</strong></span>
          )}
        </div>

        <div className="dial-stack">
          <Dial
            targetC={dragTarget ?? state.targetC}
            roomC={state.roomC}
            onChange={(c) => setDragTarget(c)}
            onCommit={(c) => { setDragTarget(null); actions.setTargetC(c); }}
            onDragStart={() => {}} />

          <div className="dial-center">
            <div>
              <div className="dial-readout">
                {(() => {
                  const tv = dragTarget ?? state.targetC;
                  return <>{Math.floor(tv)}<span className="frac">.{Math.round((tv % 1) * 10)}</span><span className="deg">°</span></>;
                })()}
              </div>
              <div className="dial-sub"><strong>{t("overview.target")}</strong> · {t("overview.room")} {state.roomC.toFixed(1)}°</div>
            </div>
          </div>
        </div>

        <div className="dial-mode-wrap">
          <div className="dial-mode">
            <button className={!paused && !manual ? "on" : ""} onClick={() => actions.unpause()} style={{ fontFamily: "Inter" }}>{t("overview.btn.schedule")}</button>
            <button className={manual ? "on" : ""} onClick={() => actions.setTargetC(state.targetC)}>{t("overview.btn.manual")}</button>
            <button className={paused ? "on" : ""} onClick={() => actions.pause()}>{t("overview.btn.pause")}</button>
          </div>
        </div>

        <div className="dial-hint">
          {paused ? (
            <>{t("overview.hint.paused", { temp: state.targetC.toFixed(1) })} <button className="link" onClick={() => actions.unpause()}>{t("overview.hint.paused_link")}</button>.</>
          ) : manual ? (
            <>{t("overview.hint.manual")} <button className="link" onClick={() => actions.unpause()}>{t("overview.hint.manual_link")}</button>.</>
          ) : isException ? (
            <>{t("overview.hint.exception", { until: mode.untilHHMM })} <button className="link" onClick={onGoExceptions}>{t("overview.hint.exception_link")}</button>.</>
          ) : (
            <>{t("overview.mode.schedule")}. {t("overview.hint.schedule")}</>
          )}
        </div>
      </div>

      <div className="section-h">
        <h2>{t("overview.history")}</h2>
        <span className="right">
          <span className="range-tabs">
            {["24h", "7d", "30d"].map((r) => (
              <button key={r} className={range === r ? "on" : ""} onClick={() => setRange(r)}>{r}</button>
            ))}
          </span>
        </span>
      </div>
      <div className="card">
        {historyError ? (
          <div className="empty-state" style={{
            padding: "40px 12px", textAlign: "center",
            fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", letterSpacing: "0.04em",
          }}>{t("overview.history.error")}</div>
        ) : !history ? (
          <div style={{ padding: "40px 12px", textAlign: "center",
            fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", letterSpacing: "0.04em" }}>
            {t("overview.history.loading")}
          </div>
        ) : historyEmpty ? (
          <div className="empty-state" style={{
            padding: "40px 12px", textAlign: "center",
            fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", letterSpacing: "0.04em",
          }}>{t("overview.history.empty")}</div>
        ) : (
          <div style={{ opacity: historyLoading ? 0.5 : 1, transition: "opacity 120ms" }}>
            <HistoryGraph data={history} range={range} locale={state.locale} />
          </div>
        )}
        <div style={{ marginTop: 10, display: "flex", gap: 16, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)", letterSpacing: "0.04em" }}>
          <span><span style={{ display: "inline-block", width: 10, height: 2, background: "var(--ember)", verticalAlign: "middle", marginRight: 6 }}></span>{t("overview.legend.target")}</span>
          <span><span style={{ display: "inline-block", width: 10, height: 1, borderTop: "1px dashed var(--ink-1)", verticalAlign: "middle", marginRight: 6 }}></span>{t("overview.legend.room")}</span>
        </div>
      </div>

      <div className="section-h">
        <h2>{t("overview.today")}</h2>
        <span className="right"><button className="btn ghost sq" onClick={onGoSchedule}>{t("overview.edit_schedule")}</button></span>
      </div>
      <div className="card">
        <div className="today-glance">
          <DayClock blocks={todayBlocks} currentSlot={slot} exceptions={todayExceptionSegments} />
          <div className="today-list">
            {todayBlocks.map((b, i) => {
              const isNow = slot >= b.start && slot < b.end;
              return (
                <div key={i} className={"row" + (isNow ? " now" : "")}>
                  <span className="sw" style={{ background: PROGRAMS[b.pgm].color }}></span>
                  <span className="name">{t(PROGRAMS[b.pgm].tk)}</span>
                  <span className="time">{slotToHHMM(b.start)}–{slotToHHMM(b.end)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Schedule ──

export function Schedule({ state, actions, t }) {
  const [selected, setSelected] = useState(null);
  const [erasing, setErasing] = useState(false);
  const [editing, setEditing] = useState(null);
  const today = nowDayIdx();
  const slot = nowSlot();

  const helpText = erasing
    ? t("schedule.help.erasing")
    : selected
      ? t("schedule.help.selected", { program: t(PROGRAMS[selected].tk) })
      : t("schedule.help.default");

  return (
    <div>
      <div className="head">
        <div className="eyebrow">{t("schedule.eyebrow")}</div>
        <h1>{t("schedule.heading")} <em>{t("schedule.heading_em")}</em></h1>
      </div>

      <div className="editor-help">{helpText}</div>

      <div className="palette">
        <button className={"pchip" + (selected == null && !erasing ? " active" : "")}
                onClick={() => { setSelected(null); setErasing(false); }}>
          {t("schedule.chip.select")}
        </button>
        {Object.values(PROGRAMS).filter((p) => p.key !== "pause").map((p) => {
          const tenths = state.predefinedTemperatures[p.key] ?? p.temp;
          return (
            <button key={p.key}
                    className={"pchip" + (selected === p.key && !erasing ? " active" : "")}
                    onClick={() => { setSelected(p.key); setErasing(false); }}>
              <span className="sw" style={{ background: p.color }}></span>
              {t(p.tk)} <span style={{ opacity: 0.65 }}>{(tenths / 10).toFixed(1)}°</span>
            </button>
          );
        })}
        <button className={"pchip erase" + (erasing ? " active" : "")}
                onClick={() => { setErasing(!erasing); setSelected(null); }}>
          {t("schedule.chip.clear")}
        </button>
      </div>

      <div className="card editor">
        <RibbonEditor
          week={state.week}
          onWeekChange={(w) => actions.setWeekLocal(w)}
          onWeekCommit={(w) => actions.commitWeek(w)}
          currentDay={today}
          currentSlot={slot}
          selectedProgram={erasing ? null : selected}
          erasing={erasing}
          t={t}
          onEditBlock={(day, idx) => setEditing({ day, idx })} />
      </div>

      {editing && (
        <BlockEditDialog
          day={editing.day}
          blockIndex={editing.idx}
          week={state.week}
          onWeekChange={(w) => actions.setWeek(w)}
          t={t}
          onClose={() => setEditing(null)} />
      )}

      <ProgramDefaults state={state} actions={actions} t={t} />
    </div>
  );
}

// ── Exceptions ──
// Backend shape: { start: [Y, M0, D, h, m], end: [Y, M0, D, h, m], temperature: pgmKey }
// M0 is 0-indexed (Jan=0). We convert to/from <input type="datetime-local"> values.

const pad2 = (n) => String(n).padStart(2, "0");

function excArrToLocal(arr) {
  if (!Array.isArray(arr) || arr.length < 5) return "";
  const [Y, M0, D, h, m] = arr;
  return `${Y}-${pad2(M0 + 1)}-${pad2(D)}T${pad2(h)}:${pad2(m)}`;
}

function localToExcArr(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s || "");
  if (!m) return null;
  return [parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), parseInt(m[4], 10), parseInt(m[5], 10)];
}

function formatExceptionWhen(exc, locale) {
  if (!Array.isArray(exc.start)) return "—";
  const fmt = (a) => excArrToDate(a).toLocaleString(locale || "en-GB", {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
  return `${fmt(exc.start)} → ${fmt(exc.end)}`;
}

function defaultNewException() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 0);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 18, 0);
  const toArr = (d) => [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()];
  return { start: toArr(start), end: toArr(end), temperature: "home" };
}

function ExceptionEditor({ initial, onSave, onCancel, onDelete, t }) {
  const [pgm, setPgm] = useState(initial.temperature || "home");
  const [startStr, setStartStr] = useState(excArrToLocal(initial.start));
  const [endStr, setEndStr] = useState(excArrToLocal(initial.end));
  const startArr = localToExcArr(startStr);
  const endArr = localToExcArr(endStr);
  const valid = startArr && endArr && excArrToDate(startArr) < excArrToDate(endArr);

  const save = () => {
    if (!valid) return;
    onSave({ ...initial, start: startArr, end: endArr, temperature: pgm });
  };

  return (
    <div className="dialog-bg" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h3>{onDelete ? t("exceptions.dialog.edit") : t("exceptions.dialog.new")}</h3>

        <div className="row">
          <label>{t("exceptions.dialog.program")}</label>
          <div className="palette" style={{ marginBottom: 0 }}>
            {Object.values(PROGRAMS).map((p) => (
              <button key={p.key}
                      className={"pchip" + (pgm === p.key ? " active" : "")}
                      onClick={() => setPgm(p.key)}>
                <span className="sw" style={{ background: p.color }}></span>
                {t(p.tk)}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 14, marginTop: 14 }}>
          <label style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 6 }}>{t("exceptions.dialog.start")}</div>
            <input type="datetime-local" value={startStr} onChange={(e) => setStartStr(e.target.value)} style={{ width: "100%" }} />
          </label>
          <label style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 6 }}>{t("exceptions.dialog.end")}</div>
            <input type="datetime-local" value={endStr} onChange={(e) => setEndStr(e.target.value)} style={{ width: "100%" }} />
          </label>
        </div>

        {!valid && (
          <div style={{ marginTop: 8, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--bad)" }}>
            {t("exceptions.dialog.error")}
          </div>
        )}

        <div className="actions">
          {onDelete && <button className="btn ghost sq" onClick={onDelete}>{t("exceptions.dialog.delete")}</button>}
          <button className="btn ghost sq" onClick={onCancel}>{t("exceptions.dialog.cancel")}</button>
          <button className="btn primary sq" onClick={save} disabled={!valid}>{t("exceptions.dialog.save")}</button>
        </div>
      </div>
    </div>
  );
}

export function Exceptions({ state, actions, t }) {
  const [editing, setEditing] = useState(null);
  // Sort upcoming first; past last.
  const sorted = useMemo(() => {
    const list = (state.exceptions || []).map((e, i) => ({ ...e, _i: i }));
    list.sort((a, b) => excArrToDate(a.start) - excArrToDate(b.start));
    return list;
  }, [state.exceptions]);

  const now = new Date();
  const activeNow = sorted.filter((e) => excArrToDate(e.start) <= now && excArrToDate(e.end) > now);
  const upcoming = sorted.filter((e) => excArrToDate(e.start) > now);
  const past = sorted.filter((e) => excArrToDate(e.end) <= now);

  const saveException = (exc) => {
    const list = (state.exceptions || []).slice();
    if (typeof exc._i === "number") {
      const { _i, ...clean } = exc;
      list[_i] = clean;
    } else {
      list.push(exc);
    }
    actions.setExceptions(list);
    setEditing(null);
  };

  const deleteException = (i) => {
    const list = (state.exceptions || []).slice();
    list.splice(i, 1);
    actions.setExceptions(list);
    setEditing(null);
  };

  const endNowException = (i) => {
    const list = (state.exceptions || []).slice();
    const n = new Date();
    list[i] = {
      ...list[i],
      end: [n.getFullYear(), n.getMonth(), n.getDate(), n.getHours(), n.getMinutes()],
    };
    actions.setExceptions(list);
  };

  const Row = ({ e, active }) => {
    const p = PROGRAMS[e.temperature] || PROGRAMS.home;
    return (
      <div className={"except" + (active ? " active-now" : "")} onClick={() => setEditing(e)} style={{ cursor: "pointer" }}>
        <div className="when">{formatExceptionWhen(e, state.locale)}</div>
        <div className="what">
          <span className="swatch" style={{ background: p.color }}></span>
          <span className="pname">{t(p.tk)}</span>
          {active && (
            <button
              className="btn ghost sq"
              style={{ marginLeft: 12 }}
              onClick={(ev) => { ev.stopPropagation(); endNowException(e._i); }}>
              {t("exceptions.end_now")}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="head">
        <div className="eyebrow">{t("exceptions.eyebrow")}</div>
        <h1>{t("exceptions.heading")} <em>{t("exceptions.heading_em")}</em></h1>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 14 }}>
        <button className="btn primary sq" onClick={() => setEditing(defaultNewException())}>
          {t("exceptions.new")}
        </button>
      </div>

      {sorted.length === 0 ? (
        <div className="except-empty">
          <div className="em-mark">∅</div>
          <h3>{t("exceptions.empty.title")}</h3>
          <p>{t("exceptions.empty.desc")}</p>
        </div>
      ) : (
        <>
          {activeNow.length > 0 && (
            <>
              <div className="section-h"><h2>{t("exceptions.active_now")}</h2></div>
              <div className="except-list">
                {activeNow.map((e) => <Row key={e._i} e={e} active />)}
              </div>
            </>
          )}
          {upcoming.length > 0 && (
            <>
              <div className="section-h"><h2>{t("exceptions.upcoming")}</h2></div>
              <div className="except-list">
                {upcoming.map((e) => <Row key={e._i} e={e} />)}
              </div>
            </>
          )}
          {past.length > 0 && (
            <>
              <div className="section-h"><h2>{t("exceptions.past")}</h2></div>
              <div className="except-list" style={{ opacity: 0.6 }}>
                {past.map((e) => <Row key={e._i} e={e} />)}
              </div>
            </>
          )}
        </>
      )}

      {editing && (
        <ExceptionEditor
          initial={editing}
          onSave={saveException}
          onCancel={() => setEditing(null)}
          onDelete={typeof editing._i === "number" ? () => deleteException(editing._i) : null}
          t={t}
        />
      )}
    </div>
  );
}

// ── Boiler ──

// Backend already decodes f8.8 OpenTherm values into `parsed_otXX` Float columns
// (see thermostart/ts/utils.py:parse_f8_8) and ships them in the v2 payload.
const OT_NUMERIC = [
  { key: "parsed_ot25", tk: "boiler.ot25", unit: "°C",  decimals: 1 },
  { key: "parsed_ot28", tk: "boiler.ot28", unit: "°C",  decimals: 1 },
  { key: "parsed_ot26", tk: "boiler.ot26", unit: "°C",  decimals: 1 },
  { key: "parsed_ot56", tk: "boiler.ot56", unit: "°C",  decimals: 1 },
  { key: "parsed_ot17", tk: "boiler.ot17", unit: "%",   decimals: 0 },
  { key: "parsed_ot18", tk: "boiler.ot18", unit: "bar", decimals: 2 },
  { key: "parsed_ot27", tk: "boiler.ot27", unit: "°C",  decimals: 1 },
];

export function Boiler({ state, t }) {
  const ot = state.ot || {};
  const enabled = state.oo === 1;

  if (!enabled) {
    return (
      <div>
        <div className="head">
          <div className="eyebrow">{t("boiler.eyebrow")}</div>
          <h1>{t("boiler.heading")} <em>{t("boiler.heading_em")}</em></h1>
        </div>
        <div className="card">
          <p>{t("boiler.disabled")}</p>
        </div>
      </div>
    );
  }

  // parsed_ot0 is { master_status: {...}, slave_status: {...} } per ts/utils.py:interpret_status.
  const slave = (ot.parsed_ot0 && ot.parsed_ot0.slave_status) || {};
  const flag = (name) => Boolean(slave[name]);

  return (
    <div>
      <div className="head">
        <div className="eyebrow">{t("boiler.eyebrow.live")}</div>
        <h1>{t("boiler.heading")} <em>{t("boiler.heading_em")}</em></h1>
      </div>
      <div className="ot-grid">
        {OT_NUMERIC.map((c) => {
          const v = ot[c.key];
          const val = v == null ? "—" : Number(v).toFixed(c.decimals);
          return (
            <div key={c.key} className="ot-cell">
              <div className="lab">{t(c.tk)}</div>
              <div className="val">{val}<em>{c.unit}</em></div>
            </div>
          );
        })}
        {[
          { tk: "boiler.flag.fault",   flag: "Fault indication" },
          { tk: "boiler.flag.ch",      flag: "CH mode" },
          { tk: "boiler.flag.dhw",     flag: "DHW mode" },
          { tk: "boiler.flag.flame",   flag: "Flame status" },
          { tk: "boiler.flag.cooling", flag: "Cooling status" },
        ].map((c) => (
          <div key={c.tk} className="ot-cell bool">
            <div className="lab">{t(c.tk)}</div>
            <div className={"val " + (flag(c.flag) ? "on" : "off")}>{flag(c.flag) ? t("boiler.status.active") : t("boiler.status.idle")}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Settings ──

export function Settings({ state, actions, t, themeMode, setThemeMode }) {
  const [hostInput, setHostInput] = useState("");
  const [portInput, setPortInput] = useState("");
  const [retentionInput, setRetentionInput] = useState("0");
  // Initialize inputs once state loads
  useMemo(() => {
    setHostInput(state.host || "");
    setPortInput(String(state.port || ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.host, state.port]);
  useMemo(() => {
    setRetentionInput(String(state.log_retention_days ?? 0));
  }, [state.log_retention_days]);

  const saveRetentionDays = () => {
    const parsed = Number.parseInt(retentionInput, 10);
    if (Number.isNaN(parsed)) {
      setRetentionInput(String(state.log_retention_days ?? 0));
      return;
    }
    const next = Math.max(0, parsed);
    setRetentionInput(String(next));
    actions.setSetting("log_retention_days", next);
  };

  return (
    <div>
      <div className="head">
        <div className="eyebrow">{t("settings.eyebrow")}</div>
        <h1>{t("settings.heading")}</h1>
      </div>
      <div className="card">
        <div className="setting">
          <div>
            <div className="label">{t("settings.appearance")}</div>
            <div className="desc">{t("settings.appearance.desc")}</div>
          </div>
          <div className="seg">
            {[{ v: "light", tk: "settings.theme.light" }, { v: "dark", tk: "settings.theme.dark" }, { v: "system", tk: "settings.theme.system" }].map((o) => (
              <button key={o.v} className={themeMode === o.v ? "on" : ""} onClick={() => setThemeMode(o.v)}>{t(o.tk)}</button>
            ))}
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="label">{t("settings.calibration")}</div>
            <div className="desc">{t("settings.calibration.desc")}</div>
          </div>
          <div className="stepper">
            <button onClick={() => actions.bumpCalib(-5)}>−</button>
            <span className="v">{state.ta >= 0 ? "+" : ""}{(state.ta / 10).toFixed(1)}°</span>
            <button onClick={() => actions.bumpCalib(5)}>+</button>
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="label">{t("settings.pause_setpoint")}</div>
            <div className="desc">{t("settings.pause_setpoint.desc")}</div>
          </div>
          <div className="stepper">
            <button onClick={() => actions.setPauseSetpoint(state.pauseSetpoint - 5)}
                    disabled={state.pauseSetpoint <= PAUSE_SETPOINT_MIN}>−</button>
            <span className="v">{(state.pauseSetpoint / 10).toFixed(1)}°</span>
            <button onClick={() => actions.setPauseSetpoint(state.pauseSetpoint + 5)}
                    disabled={state.pauseSetpoint >= PAUSE_SETPOINT_MAX}>+</button>
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="label">{t("settings.pause_dhw")}</div>
            <div className="desc">{t("settings.pause_dhw.desc")}</div>
          </div>
          <div className="seg">
            <button className={state.pauseDhw ? "on" : ""} onClick={() => actions.setPauseDhw(true)}>{t("settings.pause.on")}</button>
            <button className={!state.pauseDhw ? "on" : ""} onClick={() => actions.setPauseDhw(false)}>{t("settings.pause.off")}</button>
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="label">{t("settings.brightness")}</div>
            <div className="desc">{t("settings.brightness.desc")}</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="bar"><div style={{ width: `${state.dim}%` }}></div></div>
            <div className="stepper">
              <button onClick={() => actions.bumpDim(-25)}>−</button>
              <span className="v">{state.dim}%</span>
              <button onClick={() => actions.bumpDim(25)}>+</button>
            </div>
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="label">{t("settings.led")}</div>
            <div className="desc">{t("settings.led.desc")}</div>
          </div>
          <div className="seg">
            {[{ v: 2, tk: "settings.led.on" }, { v: 1, tk: "settings.led.errors" }, { v: 0, tk: "settings.led.off" }].map((o) => (
              <button key={o.v} className={state.sl === o.v ? "on" : ""}
                      onClick={() => actions.setSetting("sl", o.v)}>{t(o.tk)}</button>
            ))}
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="label">{t("settings.display")}</div>
            <div className="desc">{t("settings.display.desc")}</div>
          </div>
          <div className="seg">
            {[{ v: 0, tk: "settings.display.temp" }, { v: 1, tk: "settings.display.clock" }].map((o) => (
              <button key={o.v} className={state.sd === o.v ? "on" : ""}
                      onClick={() => actions.setSetting("sd", o.v)}>{t(o.tk)}</button>
            ))}
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="label">{t("settings.language")}</div>
            <div className="desc">{t("settings.language.desc")}</div>
          </div>
          <div className="seg">
            {[{ v: "en-GB", l: "EN" }, { v: "nl-NL", l: "NL" }, { v: "de-DE", l: "DE" }].map((o) => (
              <button key={o.v} className={state.locale === o.v ? "on" : ""}
                      onClick={() => actions.setSetting("locale", o.v)}>{o.l}</button>
            ))}
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="label">{t("settings.ot_logging")}</div>
            <div className="desc">{t("settings.ot_logging.desc")}</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div className="seg">
              <button className={state.log_opentherm ? "on" : ""} onClick={() => actions.setSetting("log_opentherm", true)}>{t("settings.ot_logging.on")}</button>
              <button className={!state.log_opentherm ? "on" : ""} onClick={() => actions.setSetting("log_opentherm", false)}>{t("settings.ot_logging.off")}</button>
            </div>
            {state.log_opentherm && (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={retentionInput}
                  onChange={(e) => setRetentionInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveRetentionDays();
                  }}
                  style={{ width: 96 }}
                />
                <button className="btn ghost sq" onClick={saveRetentionDays}>{t("settings.save")}</button>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)" }}>
                  {state.log_retention_days === 0 ? t("settings.ot_logging.forever") : `${state.log_retention_days}d`}
                </span>
              </div>
            )}
            {false && state.log_opentherm && (
              <div className="stepper">
                <button onClick={() => actions.setSetting("log_retention_days", Math.max(0, (state.log_retention_days || 0) - 1))}>−</button>
                <span className="v">{state.log_retention_days === 0 ? t("settings.ot_logging.forever") : `${state.log_retention_days}d`}</span>
                <button onClick={() => actions.setSetting("log_retention_days", (state.log_retention_days || 0) + 1)}>+</button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: "var(--gap)" }}>
        <div className="card-h"><h3>{t("settings.connection")}</h3></div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 120px auto", gap: 10, alignItems: "end" }}>
          <label>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 6 }}>{t("settings.host")}</div>
            <input type="text" value={hostInput} onChange={(e) => setHostInput(e.target.value)} style={{ width: "100%" }} />
          </label>
          <label>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 6 }}>{t("settings.port")}</div>
            <input type="text" value={portInput} onChange={(e) => setPortInput(e.target.value)} style={{ width: "100%" }} />
          </label>
          <button className="btn primary sq" onClick={() => {
            actions.setSetting("host", hostInput);
            const p = parseInt(portInput, 10);
            if (!Number.isNaN(p)) actions.setSetting("port", p);
          }}>{t("settings.save")}</button>
        </div>
        <div style={{ marginTop: 16, display: "flex", gap: 8, flexWrap: "wrap" }}>
          {[3, 4, 5].map((r) => (
            <button key={r} className="btn ghost sq" onClick={() => downloadFirmware(r)}>{t("settings.firmware", { hw: r })}</button>
          ))}
        </div>
        <div style={{ marginTop: 22, paddingTop: 16, borderTop: "1px solid var(--line)" }}>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 8 }}>{t("settings.device_info")}</div>
          <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 16px", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-1)" }}>
            <span style={{ color: "var(--ink-3)" }}>{t("settings.hardware")}</span><span>HW {state.hw}</span>
            <span style={{ color: "var(--ink-3)" }}>{t("settings.fw")}</span><span>v{state.fw}</span>
          </div>
        </div>
        <div style={{ marginTop: 22, paddingTop: 16, borderTop: "1px solid var(--line)", fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", letterSpacing: "0.04em" }}>
          {t("settings.classic")} <a href="/ui/switch?to=classic" style={{ color: "var(--ember)" }}>{t("settings.classic_link")}</a>
        </div>
      </div>
    </div>
  );
}
