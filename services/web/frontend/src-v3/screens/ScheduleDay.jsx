// Schedule, day view (#/schedule?day=0..6, default today): the day's blocks on
// a 24-hour column, a handle on every change to move it in 15-minute steps,
// and the programs with their temperatures.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n.js";
import { useStore } from "../store.jsx";
import { carriedFrom, minuteOfDay, program, PROGRAMS, weekday } from "../schedule.js";
import { dayName, dayShort } from "../format.js";
import { navigate } from "../components/ui.jsx";
import {
  blockHref,
  changeLimits,
  clock,
  dayAbbr,
  daySpans,
  dayTitle,
  moveChange,
  MoveArrows,
  parseDay,
  programLabel,
  programName,
  programSpoken,
  programTemp,
  shortTemp,
  STEP,
  stepTime,
  withChangeAt,
} from "../components/ScheduleParts.jsx";

const HEIGHT = 384; // px for 24 hours
const PX = HEIGHT / 1440; // px per minute
const GAP = 2; // px between two blocks
const HANDLE = 44; // handle height
const STAGGER = 74; // px a handle moves left when it would cover the one above
const HINT_ID = "ts-schedule-handle-hint";

const display = { fontFamily: "var(--font-display)", fontSize: 15, fontWeight: 600 };

function pill(dark) {
  return {
    height: 44,
    padding: "0 16px",
    borderRadius: 22,
    background: dark ? "var(--b17181C, #17181C)" : "var(--bFFFFFF, #FFFFFF)",
    color: dark ? "#FFFFFF" : "var(--t17181C, #17181C)",
    display: "flex",
    alignItems: "center",
    fontSize: 13,
    fontWeight: 600,
    textDecoration: "none",
    whiteSpace: "nowrap",
  };
}

export default function ScheduleDay({ route }) {
  const { model, actions, now } = useStore();
  const today = weekday(now);
  const day = parseDay(route.query.day, today);
  const week = model.standard_week || [];
  const spans = useMemo(() => daySpans(week, day), [week, day]);
  const carried = useMemo(() => carriedFrom(week, day), [week, day]);
  const [moving, setMoving] = useState(null); // {index, minute} while a change is moved
  const shown = moving && moving.index < spans.length - 1 ? withChangeAt(spans, moving.index, moving.minute) : spans;

  const pickDay = (d) => window.location.replace(`#/schedule?day=${d}`);

  const commitMove = (index, minute) => {
    setMoving(null);
    if (index >= spans.length - 1 || minute === spans[index].end) return;
    actions.saveWeek(moveChange(week, day, spans, index, minute)).catch(() => {});
  };

  // Handles sit on the changes; one that would cover the handle above it
  // shifts left.
  const handles = [];
  const lastTop = [];
  for (let i = 0; i < shown.length - 1; i++) {
    const top = shown[i].end * PX - HANDLE / 2;
    let level = 0;
    while (lastTop[level] !== undefined && top - lastTop[level] < HANDLE + 2) level++;
    lastTop[level] = top;
    handles.push({ index: i, minute: shown[i].end, top, right: 6 + level * STAGGER });
  }

  return (
    <>
      <header className="ts-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, color: "var(--t5E6472, #5E6472)" }}>{dayTitle(day, today)}</div>
          <h1 className="ts-h1" style={{ marginTop: 2 }}>
            {t("Schedule")}
          </h1>
        </div>
        <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
          <a href="#/schedule/week" style={pill(false)}>
            {t("Week")}
          </a>
          <a href={`#/schedule/block?day=${day}&new=1`} style={pill(true)}>
            {t("+ Block")}
          </a>
        </div>
      </header>

      <div
        role="group"
        aria-label={t("Day")}
        style={{ padding: "14px 24px 0", display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 6 }}
      >
        {[0, 1, 2, 3, 4, 5, 6].map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={d === day}
            aria-label={dayName(d)}
            onClick={() => d !== day && pickDay(d)}
            style={{
              height: 44,
              borderRadius: 14,
              border: "none",
              fontSize: 13,
              fontWeight: 600,
              background: d === day ? "var(--b17181C, #17181C)" : "var(--bFFFFFF, #FFFFFF)",
              color: d === day ? "#FFFFFF" : "var(--t17181C, #17181C)",
            }}
          >
            {dayShort(d)}
          </button>
        ))}
      </div>

      <section
        aria-label={t("Blocks on {day}", { day: dayName(day) })}
        style={{ margin: "14px 16px 0", padding: "16px 16px 16px 8px", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 28 }}
      >
        <div style={{ position: "relative", height: HEIGHT, display: "flex" }}>
          <div aria-hidden="true" style={{ position: "relative", width: 36, fontSize: 11, color: "var(--t5E6472, #5E6472)" }}>
            {["00", "06", "12", "18", "24"].map((h, i) => (
              <span key={h} style={{ position: "absolute", top: i === 4 ? HEIGHT - 12 : i * 96 - 6, right: 8 }}>
                {h}
              </span>
            ))}
          </div>
          <div style={{ position: "relative", flex: 1 }}>
            {shown.map((b, i) => (
              <Block
                key={`${day}-${i}`}
                block={b}
                last={i === shown.length - 1}
                day={day}
                carried={carried}
                model={model}
                href={blockHref(day, spans[i] || b)}
              />
            ))}
            {day === today ? <NowLine top={minuteOfDay(now) * PX} /> : null}
            {handles.map((h) => (
              <TimeHandle
                key={`${day}-${h.index}`}
                minute={spans[h.index].end}
                shownMinute={h.minute}
                top={h.top}
                right={h.right}
                {...changeLimits(spans, h.index)}
                onPreview={(m) => setMoving(m === null ? null : { index: h.index, minute: m })}
                onCommit={(m) => commitMove(h.index, m)}
                onTap={() => navigate(blockHref(day, spans[h.index + 1]))}
              />
            ))}
            <span id={HINT_ID} className="ts-sr">
              {t("Drag it, or use the arrow keys, to move it in 15-minute steps. Enter opens the block.")}
            </span>
          </div>
        </div>
      </section>
      <p style={{ margin: "10px 28px 0", fontSize: 12, lineHeight: 1.45, color: "var(--t5E6472, #5E6472)" }}>
        {t("Tap a block to change it, drag a time to move it. Changes save straight away. One-off changes live in Agenda.")}
      </p>

      <section style={{ padding: "12px 24px 0" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13, marginBottom: 8 }}>
          <span style={{ color: "var(--t5E6472, #5E6472)" }}>{t("Programs")}</span>
          <a href="#/programs" style={{ fontWeight: 600, textDecoration: "none" }}>
            {t("Temperatures & hot water →")}
          </a>
        </div>
        <div style={{ display: "flex", gap: 6, overflowX: "auto", scrollbarWidth: "none" }}>
          {PROGRAMS.map((p) => (
            <span
              key={p.key}
              style={{
                flexShrink: 0,
                height: 36,
                padding: "0 12px",
                borderRadius: 12,
                background: p.bg,
                display: "flex",
                alignItems: "center",
                fontSize: 13,
                fontWeight: 500,
                whiteSpace: "nowrap",
              }}
            >
              {programLabel(model, p.key)}
            </span>
          ))}
        </div>
      </section>
    </>
  );
}

// The block's time line and spoken label.
function describe(block, last, day, carried, model) {
  const from = clock(block.start);
  const to = clock(block.end);
  const who = programSpoken(model, block.key);
  if (block.carried && carried) {
    const time = clock(carried.minute);
    return {
      text: t("{from}–{to} · carried over from {day} {time}", { from, to, day: dayAbbr(carried.day), time }),
      label:
        carried.day === (day + 6) % 7
          ? t("{program}, {from} to {to}, carried over from {time} the day before", { program: who, from, to, time })
          : t("{program}, {from} to {to}, carried over from {day} {time}", { program: who, from, to, day: dayName(carried.day), time }),
    };
  }
  if (last && block.until) {
    const time = clock(block.until.minute);
    return {
      text: t("{from} → {to} {day}", { from, to: time, day: dayAbbr(block.until.day) }),
      label:
        block.until.day === (day + 1) % 7
          ? t("{program}, from {from}, continues past midnight until {time}", { program: who, from, time })
          : t("{program}, from {from}, continues until {day} {time}", { program: who, from, day: dayName(block.until.day), time }),
    };
  }
  return { text: `${from}–${to}`, label: t("{program}, {from} to {to}", { program: who, from, to }) };
}

function Block({ block, last, day, carried, model, href }) {
  const top = block.start * PX + GAP;
  const height = Math.max(2, (block.end - block.start) * PX - 2 * GAP);
  const { text, label } = describe(block, last, day, carried, model);
  const name = programName(block.key);
  const temp = shortTemp(programTemp(model, block.key));
  const sub = { fontSize: 12, color: "var(--t3A3F4B, #3A3F4B)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
  return (
    <a
      href={href}
      aria-label={label}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top,
        height,
        boxSizing: "border-box",
        padding: height >= 46 ? (height < 60 ? "7px 12px" : "8px 12px") : "0 12px",
        borderRadius: height >= 22 ? 14 : 4,
        background: program(block.key).bg,
        color: "var(--t17181C, #17181C)",
        textDecoration: "none",
        display: "block",
        overflow: "hidden",
      }}
    >
      {height >= 46 ? (
        <>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, marginRight: 76 }}>
            <span style={display}>{name}</span>
            <span style={display}>{temp}</span>
          </div>
          <div style={{ ...sub, marginTop: 2 }}>{text}</div>
        </>
      ) : height >= 22 ? (
        <div style={{ height: "100%", display: "flex", alignItems: "center", gap: 8, marginRight: 76, whiteSpace: "nowrap", overflow: "hidden" }}>
          <span style={{ ...display, fontSize: 13 }}>
            {name} {temp}
          </span>
          <span style={sub}>{text}</span>
        </div>
      ) : null}
    </a>
  );
}

function NowLine({ top }) {
  return (
    <>
      <div
        aria-hidden="true"
        style={{ position: "absolute", left: -6, right: 0, top: top - 1, height: 2, background: "var(--t17181C, #17181C)", pointerEvents: "none" }}
      />
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          left: -10,
          top: top - 5,
          width: 10,
          height: 10,
          borderRadius: "50%",
          background: "var(--t17181C, #17181C)",
          pointerEvents: "none",
        }}
      />
    </>
  );
}

// The time on a change between two blocks. Drag it up or down (or use the
// arrow keys) to move the change; it saves on release (or 0.8 s after the last
// key). A tap or Enter opens the block that starts there.
function TimeHandle({ minute, shownMinute, top, right, lo, hi, onPreview, onCommit, onTap }) {
  const latest = useRef(null);
  latest.current = { minute, onPreview, onCommit };
  const drag = useRef(null); // {id, y, base, current, moved}
  const ignoreClickUntil = useRef(0); // the click that follows a drag
  const keyMove = useRef(null); // {minute, timer} while arrow keys move it
  const canMove = lo <= hi;
  const clamp = (m) => Math.min(hi, Math.max(lo, m));

  const finishKeys = () => {
    const k = keyMove.current;
    if (!k) return;
    keyMove.current = null;
    clearTimeout(k.timer);
    const p = latest.current;
    if (k.minute !== p.minute) p.onCommit(k.minute);
    else p.onPreview(null);
  };
  useEffect(() => () => finishKeys(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const onPointerDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (!canMove) return;
    finishKeys();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, y: e.clientY, base: shownMinute, current: shownMinute, moved: false };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) < 4) return;
    d.moved = true;
    const next = clamp(Math.round((d.base + dy / PX) / STEP) * STEP);
    if (next !== d.current) {
      d.current = next;
      onPreview(next);
    }
  };
  const onPointerUp = (e) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) return; // a tap: the click opens the block
    ignoreClickUntil.current = Date.now() + 500;
    if (d.current !== minute) onCommit(d.current);
    else onPreview(null);
  };
  const onPointerCancel = () => {
    if (!drag.current) return;
    drag.current = null;
    onPreview(null);
  };
  const onClick = () => {
    if (Date.now() < ignoreClickUntil.current) return;
    finishKeys();
    onTap();
  };
  const onKeyDown = (e) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      if (!canMove) return;
      const from = keyMove.current ? keyMove.current.minute : shownMinute;
      const next = clamp(stepTime(from, e.key === "ArrowUp" ? -1 : 1));
      if (keyMove.current) clearTimeout(keyMove.current.timer);
      keyMove.current = { minute: next, timer: setTimeout(finishKeys, 800) };
      onPreview(next);
    } else if (e.key === "Escape" && keyMove.current) {
      clearTimeout(keyMove.current.timer);
      keyMove.current = null;
      onPreview(null);
    }
  };

  return (
    <button
      type="button"
      aria-label={t("Move the {time} change", { time: clock(shownMinute) })}
      aria-describedby={HINT_ID}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onBlur={finishKeys}
      style={{
        position: "absolute",
        right,
        top,
        height: HANDLE,
        padding: "0 10px",
        display: "flex",
        alignItems: "center",
        gap: 6,
        borderRadius: 22,
        border: "1px solid var(--lD6D9E0, #D6D9E0)",
        background: "var(--bFFFFFF, #FFFFFF)",
        color: "var(--t17181C, #17181C)",
        fontSize: 12,
        fontWeight: 600,
        fontVariantNumeric: "tabular-nums",
        boxShadow: "0 1px 3px rgba(23,24,28,0.12)",
        touchAction: "none",
        userSelect: "none",
        cursor: canMove ? "ns-resize" : "pointer",
        zIndex: 2,
      }}
    >
      <MoveArrows />
      {clock(shownMinute)}
    </button>
  );
}
