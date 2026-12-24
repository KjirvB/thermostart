// Schedule: one day as a 24-hour column, the whole week to paint on, and the
// programs. A phone shows the day (#/schedule) or the week (#/schedule/week);
// a wide screen shows both. ?day=0..6 is the chosen day; ?new=1 or
// ?start=&end= opens the block editor on top.
import React, { useEffect, useMemo, useRef, useState } from "react";
import BlockEdit from "../components/BlockEdit.jsx";
import { Head, Icon, soft, Stepper, strong, Swatch } from "../components/ui.jsx";
import {
  changeLimits,
  clock,
  dayAbbr,
  daySpans,
  dayTitle,
  moveChange,
  parseDay,
  programLabel,
  programName,
  programSpoken,
  sameWeek,
  STEP,
  stepTime,
  withChangeAt,
} from "../lib/blocks.js";
import { dayName, dayShort, deg } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { carriedFrom, hasHotWaterControl, minuteOfDay, setBlock, weekday } from "../lib/schedule.js";
import { navigate, replace } from "../router.js";
import { useStore } from "../store.jsx";

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const HOURS = ["00", "06", "12", "18", "24"];
const HEIGHT = 456; // px for 24 hours, as in styles.css (.column)
const PX = HEIGHT / 1440; // px per minute
const HANDLE = 44;
const blockHref = (path, day, block) => `${path}?day=${day}&start=${block.start}&end=${block.editEnd}`;

export default function Schedule({ route }) {
  const { model, now } = useStore();
  const { path, query } = route;
  const today = weekday(now);
  const day = parseDay(query.day, today);
  const inWeek = path === "/schedule/week";
  const editing = query.new === "1" || query.start !== undefined;

  return (
    <>
      <Head
        eyebrow={
          <>
            <span className="only-phone">{inWeek ? t("The whole week") : dayTitle(day, today)}</span>
            <span className="only-wide">{t("The whole week")}</span>
          </>
        }
        title={t("Schedule")}
      >
        <nav className="seg only-phone" aria-label={t("View")}>
          <a href={`#/schedule?day=${day}`} aria-current={inWeek ? undefined : "page"}>
            {t("Day")}
          </a>
          <a href="#/schedule/week" aria-current={inWeek ? "page" : undefined}>
            {t("Week")}
          </a>
        </nav>
      </Head>
      <div className={`sched ${inWeek ? "is-week" : "is-day"}`} style={{ marginTop: 14 }}>
        <div className="sched-left">
          <Week path={path} today={today} />
          <Programs />
        </div>
        <section className="daypart" aria-label={dayName(day)}>
          <div className="row between only-wide">
            <h2 className="d" style={{ fontSize: 22 }}>
              {dayTitle(day, today)}
            </h2>
            <a className="btn primary" href={`#${path}?day=${day}&new=1`}>
              {t("New block")}
            </a>
          </div>
          <nav className="daypicker" aria-label={t("Day")}>
            {DAYS.map((d) => (
              <a
                key={d}
                href={`#${path}?day=${d}`}
                aria-label={dayName(d)}
                aria-current={d === day ? "true" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  replace(`${path}?day=${d}`);
                }}
              >
                {dayShort(d)}
                <span className="dot" aria-hidden="true" style={d === today ? { background: d === day ? "var(--bg-0)" : "var(--ember)" } : undefined} />
              </a>
            ))}
          </nav>
          <DayColumn key={day} day={day} path={path} isToday={day === today} />
          <div className="row between">
            <p className="note grow">{t("Drag a time to move it. Tap a block to edit it.")}</p>
            <a className="btn primary only-phone" href={`#${path}?day=${day}&new=1`}>
              {t("New block")}
            </a>
          </div>
        </section>
      </div>
      {editing ? <BlockEdit key={JSON.stringify(query)} day={day} query={query} week={model.standard_week || []} onClose={() => replace(`${path}?day=${day}`)} /> : null}
    </>
  );
}

// ── one day ──

function DayColumn({ day, path, isToday }) {
  const { model, actions, now } = useStore();
  const week = model.standard_week || [];
  const spans = useMemo(() => daySpans(week, day), [week, day]);
  const carried = useMemo(() => carriedFrom(week, day), [week, day]);
  const [moving, setMoving] = useState(null); // { index, minute } while a time is moved
  const pending = useRef(null); // the same, readable at once
  const timer = useRef(null);
  const commit = useRef(null);

  const preview = (value) => {
    pending.current = value;
    setMoving(value);
  };
  commit.current = () => {
    clearTimeout(timer.current);
    const m = pending.current;
    preview(null);
    if (m && m.index < spans.length - 1 && m.minute !== spans[m.index].end) {
      actions.saveWeek(moveChange(week, day, spans, m.index, m.minute));
    }
  };
  // A move by keyboard that still waits is saved when the day closes.
  useEffect(() => () => commit.current(), []);

  const blocks = moving && moving.index < spans.length - 1 ? withChangeAt(spans, moving.index, moving.minute) : spans;

  const note = (b, i) => {
    if (b.carried && carried) return t("since {day} {time}", { day: dayAbbr(carried.day), time: clock(carried.minute) });
    if (i === blocks.length - 1 && b.until) {
      return t("{from} to {day} {time}", { from: clock(b.start), day: dayAbbr(b.until.day), time: clock(b.until.minute) });
    }
    return `${clock(b.start)}–${clock(b.end)}`;
  };

  // A handle that would cover the one above it moves to the left.
  const tops = [];
  const handles = blocks.slice(0, -1).map((b, index) => {
    const top = b.end * PX - HANDLE / 2;
    let level = 0;
    while (tops[level] !== undefined && top - tops[level] < HANDLE + 2) level++;
    tops[level] = top;
    return { index, minute: b.end, top, right: 6 + level * 80 };
  });

  return (
    <div className="card" style={{ padding: "16px 12px 14px" }}>
      <div className="column">
        {HOURS.map((h) => (
          <span key={h} className="axis" aria-hidden="true" style={{ top: Number(h) * 60 * PX }}>
            {h}
          </span>
        ))}
        <div className="column-in">
          {blocks.map((b, i) => {
            const height = Math.max(2, (b.end - b.start) * PX - 3);
            const text = note(b, i);
            return (
              <a
                key={i}
                className="block"
                href={`#${blockHref(path, day, spans[i] || b)}`}
                aria-label={`${programSpoken(model, b.key)}, ${text}`}
                style={{ top: b.start * PX + 1.5, height, background: soft(b.key), paddingTop: height >= 48 ? 9 : 0 }}
              >
                {height >= 20 ? (
                  <b style={height >= 48 ? { fontSize: 17, lineHeight: 1.2 } : { fontSize: 14, lineHeight: `${height}px` }}>{programLabel(model, b.key)}</b>
                ) : null}
                {height >= 48 ? <small>{text}</small> : null}
              </a>
            );
          })}
          {isToday ? (
            <span aria-hidden="true">
              <span className="nowline" style={{ top: minuteOfDay(now) * PX }} />
              <span className="nowtime" style={{ top: minuteOfDay(now) * PX }}>
                {clock(minuteOfDay(now))}
              </span>
            </span>
          ) : null}
          {handles.map((h) => (
            <Handle
              key={h.index}
              {...h}
              limits={changeLimits(spans, h.index)}
              onMove={(minute, byKey) => {
                clearTimeout(timer.current);
                preview({ index: h.index, minute });
                if (byKey) timer.current = setTimeout(() => commit.current(), 800);
              }}
              onDone={() => commit.current()}
              onCancel={() => {
                clearTimeout(timer.current);
                preview(null);
              }}
              onOpen={() => navigate(blockHref(path, day, spans[h.index + 1]))}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// The time between two blocks: drag it, or use the arrow keys. A tap or Enter
// opens the block that starts there.
function Handle({ minute, top, right, limits, onMove, onDone, onCancel, onOpen }) {
  const drag = useRef(null); // { y, from }
  const dragged = useRef(false);
  const { lo, hi } = limits;
  const clamp = (m) => Math.min(hi, Math.max(lo, m));
  const fixed = lo > hi;

  const down = (e) => {
    dragged.current = false;
    if (fixed || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, from: minute };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (!dragged.current && Math.abs(dy) < 4) return;
    dragged.current = true;
    onMove(clamp(Math.round((d.from + dy / PX) / STEP) * STEP));
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    if (dragged.current) onDone();
  };
  const cancel = () => {
    drag.current = null;
    onCancel();
  };
  const key = (e) => {
    const dir = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (e.key === "Escape") onCancel();
    if (!dir) return;
    e.preventDefault();
    if (!fixed) onMove(clamp(stepTime(minute, dir)), true);
  };

  return (
    <button
      type="button"
      className="handle"
      aria-label={t("Move the {time} change", { time: clock(minute) })}
      style={{ top, right }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onKeyDown={key}
      onBlur={onDone}
      onClick={(e) => {
        // detail is 0 for a key press; the click after a drag is not a tap
        if (e.detail && dragged.current) return;
        onDone();
        onOpen();
      }}
    >
      <svg width="9" height="14" viewBox="0 0 10 14" fill="none" stroke="var(--ink-2)" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M1 5l4-4 4 4M1 9l4 4 4-4" />
      </svg>
      {clock(minute)}
    </button>
  );
}

// ── the week ──

const TOOLS = ["select", "home", "comfort", "not_home", "anti_freeze", "clear"];
const slotAt = (e, box) => Math.min(95, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * 96))) * STEP;

function Week({ path, today }) {
  const { model, actions, now, toast } = useStore();
  const week = model.standard_week || [];
  const latest = useRef(week);
  latest.current = week;
  const [tool, setTool] = useState("select");
  const [paint, setPaint] = useState(null); // { day, from, to }
  const stroke = useRef(null); // { day, box, anchor, from, to }

  const selecting = tool === "select";
  const key = tool === "clear" ? "pause" : tool; // "pause" is Base in the week
  const shown = useMemo(() => (paint ? setBlock(week, paint.day, paint.from, paint.to, key) : week), [week, paint, key]);
  const days = useMemo(() => DAYS.map((d) => daySpans(shown, d)), [shown]);

  const extend = (e) => {
    const s = stroke.current;
    const slot = slotAt(e, s.box);
    s.from = Math.min(s.anchor, slot);
    s.to = Math.max(s.anchor, slot) + STEP;
    setPaint({ day: s.day, from: s.from, to: s.to });
  };
  const down = (e, day) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const box = e.currentTarget.getBoundingClientRect();
    stroke.current = { day, box, anchor: slotAt(e, box) };
    extend(e);
  };
  const up = () => {
    const s = stroke.current;
    if (!s) return;
    stroke.current = null;
    setPaint(null);
    const before = week;
    const next = setBlock(week, s.day, s.from, s.to, key);
    if (sameWeek(next, before)) return;
    actions.saveWeek(next);
    const message = t("{program} on {day}, {from}–{to}.", {
      program: programName(key),
      day: dayName(s.day),
      from: clock(s.from),
      to: clock(s.to),
    });
    const undo = () => {
      if (sameWeek(latest.current, next)) actions.saveWeek(before);
      else toast(t("Can't undo: the schedule has changed since."));
    };
    toast(message, { action: { label: t("Undo"), run: undo } });
  };
  // The browser took over the touch, to scroll the page.
  const cancel = () => {
    stroke.current = null;
    setPaint(null);
  };

  let help = t("Drag across the hours to paint {program}.", { program: programName(key) });
  if (selecting) help = t("Tap a block to edit it, or pick a program and drag across the hours.");
  if (tool === "clear") help = t("Drag across the hours to set them back to Base.");

  return (
    <section className="weekpart" aria-label={t("The whole week")}>
      <div className="chips" role="group" aria-label={t("Tool")}>
        {TOOLS.map((id) => {
          const k = id === "clear" ? "pause" : id;
          return id === "select" ? (
            <button key={id} type="button" className="chip plain" aria-pressed={selecting} onClick={() => setTool(id)}>
              {t("Select")}
            </button>
          ) : (
            <button key={id} type="button" className="chip" aria-pressed={id === tool} style={{ background: soft(k) }} onClick={() => setTool(id)}>
              <Swatch color={strong(k)} />
              {id === "clear" ? t("Clear") : programLabel(model, k)}
            </button>
          );
        })}
      </div>
      <p className="note" role="status" style={{ minHeight: 40, fontSize: 14, lineHeight: "20px" }}>
        {paint ? (
          <span className="m" style={{ color: "var(--ink-0)", fontWeight: 500 }}>
            {programName(key)} · {dayAbbr(paint.day)} {clock(paint.from)}–{clock(paint.to)}
          </span>
        ) : (
          help
        )}
      </p>
      <div className="card week">
        <div className="hours" aria-hidden="true">
          {HOURS.map((h) => (
            <span key={h}>{h}</span>
          ))}
        </div>
        {days.map((blocks, d) => (
          <div key={d} className="weekrow" role="group" aria-label={dayName(d)}>
            <a href={`#/schedule?day=${d}`} aria-label={dayName(d)} className={d === today ? "today" : undefined}>
              {dayAbbr(d)}
            </a>
            <div
              className={`track${selecting ? "" : " painting"}`}
              onPointerDown={selecting ? undefined : (e) => down(e, d)}
              onPointerMove={(e) => stroke.current && extend(e)}
              onPointerUp={up}
              onPointerCancel={cancel}
            >
              {blocks.map((b, i) => {
                const style = { left: `${b.start / 14.4}%`, width: `calc(${(b.end - b.start) / 14.4}% - 2px)`, background: soft(b.key) };
                return selecting ? (
                  <a
                    key={i}
                    href={`#${blockHref(path, d, b)}`}
                    draggable={false}
                    aria-label={t("{program}, {from} to {to}", { program: programSpoken(model, b.key), from: clock(b.start), to: clock(b.end) })}
                    style={style}
                  />
                ) : (
                  <i key={i} style={style} />
                );
              })}
              {d === today ? <span className="nowmark" aria-hidden="true" style={{ left: `${minuteOfDay(now) / 14.4}%` }} /> : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ── programs ──

function Programs() {
  const { model, actions } = useStore();
  const water = hasHotWaterControl(model);
  const rows = ["home", "pause", "comfort", "not_home", "anti_freeze"].map((key) => ({
    key,
    name: programName(key),
    color: strong(key),
    temp: model.predefined_temperatures?.[key],
    max: 300,
    ready: !!model.dhw_programs?.[key],
    saveTemp: (v) => actions.saveProgramTemp(key, v),
    saveWater: (on) => actions.saveProgramWater(key, on),
  }));
  // The pause button on Home, not the "pause" program (that one is Base).
  rows.push({
    key: "away",
    name: t("Pause"),
    color: "var(--ink-3)",
    temp: model.pause_setpoint,
    max: 200,
    ready: !!model.pause_dhw,
    saveTemp: actions.savePauseTemp,
    saveWater: actions.savePauseWater,
  });

  return (
    <section className="programs">
      <div className="row between" style={{ margin: "6px 0 10px" }}>
        <h2 className="h2">{t("Programs")}</h2>
        <span className="lab">{water ? t("Hot water · Temp") : t("Temp")}</span>
      </div>
      <div className="card" style={{ padding: "4px 12px 4px 16px" }}>
        {rows.map((r) => (
          <div key={r.key} className={`program${r.key === "away" ? " pause" : ""}`}>
            <Swatch color={r.color} />
            <span className="d grow" style={{ fontSize: 15 }}>
              {r.name}
            </span>
            {water ? (
              <button
                type="button"
                className="water"
                aria-pressed={r.ready}
                aria-label={t("Hot water ready during {program}", { program: r.name })}
                onClick={() => r.saveWater(!r.ready)}
              >
                <Icon name="drop" size={14} />
                {r.ready ? t("Ready") : t("Saving")}
              </button>
            ) : null}
            {r.temp === null || r.temp === undefined ? null : (
              <Stepper
                slim
                value={r.temp}
                min={50}
                max={r.max}
                format={deg}
                onSave={r.saveTemp}
                downLabel={t("{name} half a degree cooler", { name: r.name })}
                upLabel={t("{name} half a degree warmer", { name: r.name })}
              />
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
