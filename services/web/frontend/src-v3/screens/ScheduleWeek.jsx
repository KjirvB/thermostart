// Schedule, week painter (#/schedule/week): the seven days as rows from 00 to
// 24. Pick a program and drag across hours to paint it (15-minute steps,
// saved on release), or use Select to open a block or drag the edge between
// two blocks. Every block is also a button, so the keyboard gets to the block
// editor.
import React, { useMemo, useRef, useState } from "react";
import { t } from "../i18n.js";
import { useStore } from "../store.jsx";
import { minuteOfDay, program, PROGRAMS, setBlock, weekday } from "../schedule.js";
import { dayName } from "../format.js";
import { navigate } from "../components/ui.jsx";
import {
  blockHref,
  changeLimits,
  clock,
  dayAbbr,
  daySpans,
  moveChange,
  programLabel,
  programName,
  programSpoken,
  sameWeek,
  STEP,
  withChangeAt,
} from "../components/ScheduleParts.jsx";

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const TOOLS = ["select", "home", "not_home", "comfort", "anti_freeze", "clear"];
const ROW = 40; // px row height
const ROW_GAP = 8;
const LABEL = 40; // px for the day label and its gap

const toolKey = (tool) => (tool === "clear" ? "pause" : tool);
const pct = (minutes) => (minutes / 1440) * 100;

// Minute of the day under the pointer, 0..1439.
function minuteAt(rect, x) {
  return Math.min(1439, Math.max(0, ((x - rect.left) / rect.width) * 1440));
}

// The change between two blocks nearest to the pointer, if close enough.
function edgeAt(blocks, rect, x, reach) {
  let best = null;
  for (let i = 0; i < blocks.length - 1; i++) {
    const dist = Math.abs(rect.left + (blocks[i].end / 1440) * rect.width - x);
    if (dist <= reach && (!best || dist < best.dist)) best = { index: i, dist };
  }
  return best;
}

// "6h 0m"
function lengthText(minutes) {
  return t("{h}h {m}m", { h: Math.floor(minutes / 60), m: minutes % 60 });
}

export default function ScheduleWeek() {
  const { model, actions, now, toast } = useStore();
  const week = model.standard_week || [];
  const weekRef = useRef(week);
  weekRef.current = week;
  const today = weekday(now);
  const spans = useMemo(() => DAYS.map((d) => daySpans(week, d)), [week]);

  const [tool, setTool] = useState("select");
  const [paint, setPaint] = useState(null); // {day, from, to} while painting
  const [edge, setEdge] = useState(null); // {day, index, minute} while an edge moves
  const gesture = useRef(null);
  const ignoreClicksUntil = useRef(0);
  const painting = tool !== "select";

  // ── pointer: paint (program tools) or move an edge (Select) ──

  const onPointerDown = (e, day) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const track = e.currentTarget;
    const rect = track.getBoundingClientRect();
    if (painting) {
      track.setPointerCapture(e.pointerId);
      const slot = Math.min(1440 - STEP, Math.floor(minuteAt(rect, e.clientX) / STEP) * STEP);
      gesture.current = { kind: "paint", id: e.pointerId, day, rect, anchor: slot, from: slot, to: slot + STEP };
      setPaint({ day, from: slot, to: slot + STEP });
      return;
    }
    const near = edgeAt(spans[day], rect, e.clientX, e.pointerType === "mouse" ? 8 : 14);
    if (!near) return; // a plain tap: the block's click opens it
    const { lo, hi } = changeLimits(spans[day], near.index);
    if (lo > hi) return;
    gesture.current = { kind: "edge", id: e.pointerId, day, rect, track, x: e.clientX, index: near.index, lo, hi, minute: null };
  };

  const onPointerMove = (e, day) => {
    const g = gesture.current;
    if (!g) {
      // Show where an edge can be grabbed.
      if (!painting && e.pointerType === "mouse") {
        const near = edgeAt(spans[day], e.currentTarget.getBoundingClientRect(), e.clientX, 8);
        e.currentTarget.style.cursor = near ? "col-resize" : "pointer";
      }
      return;
    }
    if (g.id !== e.pointerId) return;
    const m = minuteAt(g.rect, e.clientX);
    if (g.kind === "paint") {
      const slot = Math.min(1440 - STEP, Math.floor(m / STEP) * STEP);
      const from = Math.min(g.anchor, slot);
      const to = Math.max(g.anchor, slot) + STEP;
      if (from !== g.from || to !== g.to) {
        g.from = from;
        g.to = to;
        setPaint({ day: g.day, from, to });
      }
      return;
    }
    if (g.minute === null) {
      if (Math.abs(e.clientX - g.x) < 4) return;
      g.track.setPointerCapture(e.pointerId);
    }
    const next = Math.min(g.hi, Math.max(g.lo, Math.round(m / STEP) * STEP));
    if (next !== g.minute) {
      g.minute = next;
      setEdge({ day: g.day, index: g.index, minute: next });
    }
  };

  const onPointerUp = (e) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (g.kind === "paint") {
      ignoreClicksUntil.current = Date.now() + 500;
      setPaint(null);
      commitPaint(g.day, g.from, g.to);
      return;
    }
    if (g.minute === null) return; // a tap
    ignoreClicksUntil.current = Date.now() + 500;
    setEdge(null);
    const blocks = spans[g.day];
    if (g.minute !== blocks[g.index].end) {
      actions.saveWeek(moveChange(week, g.day, blocks, g.index, g.minute)).catch(() => {});
    }
  };

  const onPointerCancel = () => {
    gesture.current = null;
    setPaint(null);
    setEdge(null);
  };

  const commitPaint = (day, from, to) => {
    const key = toolKey(tool);
    const before = week;
    const next = setBlock(week, day, from, to, key);
    if (sameWeek(next, before)) return;
    actions.saveWeek(next).catch(() => {});
    toast(t("{program} on {day}, {from}–{to}.", { program: programName(key), day: dayName(day), from: clock(from), to: clock(to) }), "info", {
      label: t("Undo"),
      run: () => {
        if (sameWeek(weekRef.current, next)) actions.saveWeek(before).catch(() => {});
        else toast(t("Can't undo: the schedule has changed since."));
      },
    });
  };

  const openBlock = (day, block) => {
    if (Date.now() < ignoreClicksUntil.current) return; // the click after a drag
    navigate(blockHref(day, block, "week"));
  };

  // ── text ──

  const help =
    tool === "select"
      ? t("Tap a block to change it exactly, or drag its edges to make it longer or shorter.")
      : tool === "clear"
        ? t("Drag across hours to clear them back to {program}.", { program: programLabel(model, "pause") })
        : t("Drag across hours to fill them with {program}. Drag again with another program to paint over it.", {
            program: programName(tool),
          });

  const used = new Set(spans.flat().map((b) => b.key));
  const legend = [...PROGRAMS.map((p) => p.key).filter((k) => used.has(k)), ...[...used].filter((k) => !PROGRAMS.some((p) => p.key === k))];
  const sig = (blocks) => JSON.stringify(blocks.map((b) => [b.start, b.end, b.key]));
  const sameEveryDay = spans.every((blocks) => sig(blocks) === sig(spans[0]));
  const everyDay = sameEveryDay
    ? spans[0]
        .filter((b) => b.key !== "pause")
        .map((b) => `${programName(b.key)} ${clock(b.start)}–${clock(b.end)}`)
        .join(", ")
    : "";

  return (
    <>
      <header className="ts-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, color: "var(--t5E6472, #5E6472)" }}>{t("The whole week")}</div>
          <h1 className="ts-h1" style={{ marginTop: 2 }}>
            {t("Schedule")}
          </h1>
        </div>
        <a
          href="#/schedule"
          style={{
            height: 44,
            padding: "0 16px",
            borderRadius: 22,
            background: "var(--bFFFFFF, #FFFFFF)",
            color: "var(--t17181C, #17181C)",
            display: "flex",
            alignItems: "center",
            fontSize: 13,
            fontWeight: 600,
            textDecoration: "none",
            flexShrink: 0,
          }}
        >
          {t("Day")}
        </a>
      </header>

      <section style={{ padding: "14px 0 0" }}>
        <div
          role="radiogroup"
          aria-label={t("Tool")}
          style={{ padding: "0 24px", display: "flex", gap: 6, overflowX: "auto", scrollbarWidth: "none" }}
        >
          {TOOLS.map((id) => {
            const on = id === tool;
            const key = toolKey(id);
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setTool(id)}
                style={{
                  flexShrink: 0,
                  whiteSpace: "nowrap",
                  height: 44,
                  padding: "0 12px",
                  borderRadius: 14,
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  border: on ? "2px solid var(--l17181C, #17181C)" : "2px solid transparent",
                  background: id === "select" ? "var(--bFFFFFF, #FFFFFF)" : program(key).bg,
                  color: id === "clear" ? "var(--t5B21B6, #5B21B6)" : "var(--t17181C, #17181C)",
                }}
              >
                {id !== "select" ? (
                  <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: program(key).color }} />
                ) : null}
                {id === "select" ? t("Select") : id === "clear" ? t("Clear") : programLabel(model, key)}
              </button>
            );
          })}
        </div>
        <p style={{ margin: "10px 24px 0", minHeight: 36, fontSize: 13, lineHeight: 1.4, color: "var(--t3A3F4B, #3A3F4B)" }}>{help}</p>
      </section>

      <section style={{ margin: "10px 16px 0", padding: "16px 14px 14px", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 28 }}>
        <div
          aria-hidden="true"
          style={{
            display: "flex",
            justifyContent: "space-between",
            paddingLeft: LABEL,
            fontSize: 11,
            color: "var(--t5E6472, #5E6472)",
            marginBottom: 8,
          }}
        >
          <span>00</span>
          <span>06</span>
          <span>12</span>
          <span>18</span>
          <span>24</span>
        </div>
        <div
          style={{
            position: "relative",
            display: "flex",
            flexDirection: "column",
            gap: ROW_GAP,
            userSelect: "none",
            WebkitUserSelect: "none",
            touchAction: painting ? "none" : "pan-y",
          }}
        >
          {DAYS.map((d) => {
            const blocks = edge && edge.day === d ? withChangeAt(spans[d], edge.index, edge.minute) : spans[d];
            return (
              <div key={d} role="group" aria-label={dayName(d)} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 32,
                    flexShrink: 0,
                    fontSize: 12,
                    fontWeight: d === today ? 700 : 500,
                    color: d === today ? "var(--t17181C, #17181C)" : "var(--t3A3F4B, #3A3F4B)",
                  }}
                >
                  {dayAbbr(d)}
                </span>
                <div
                  onPointerDown={(e) => onPointerDown(e, d)}
                  onPointerMove={(e) => onPointerMove(e, d)}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerCancel}
                  style={{ flex: 1, height: ROW, position: "relative", cursor: painting ? "crosshair" : undefined }}
                >
                  {blocks.map((b, i) => (
                    <WeekBlock
                      key={i}
                      block={b}
                      first={i === 0}
                      last={i === blocks.length - 1}
                      label={t("{program}, {from} to {to}", {
                        program: programSpoken(model, b.key),
                        from: clock(b.start),
                        to: clock(b.end),
                      })}
                      onClick={() => openBlock(d, spans[d][i] || b)}
                    />
                  ))}
                  {d === today ? (
                    <div
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        left: `${pct(minuteOfDay(now))}%`,
                        top: -4,
                        bottom: -4,
                        width: 3,
                        marginLeft: -1,
                        background: "var(--t17181C, #17181C)",
                        borderRadius: 2,
                        pointerEvents: "none",
                        zIndex: 1,
                      }}
                    />
                  ) : null}
                  {paint && paint.day === d ? (
                    <div
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        left: `${pct(paint.from)}%`,
                        width: `${pct(paint.to - paint.from)}%`,
                        borderRadius: 4,
                        border: "2px solid var(--l17181C, #17181C)",
                        boxSizing: "border-box",
                        background: program(toolKey(tool)).bg,
                        pointerEvents: "none",
                        zIndex: 2,
                      }}
                    />
                  ) : null}
                </div>
              </div>
            );
          })}
          {paint ? <PaintTip paint={paint} name={programName(toolKey(tool))} /> : null}
        </div>
      </section>

      <div
        aria-hidden="true"
        style={{ margin: "10px 28px 0", display: "flex", flexWrap: "wrap", gap: "6px 14px", fontSize: 12, color: "var(--t3A3F4B, #3A3F4B)" }}
      >
        {legend.map((k) => (
          <span key={k} style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: program(k).color }} />
            {programLabel(model, k)}
          </span>
        ))}
        {everyDay ? <span>{t("Every day: {blocks}", { blocks: everyDay })}</span> : null}
      </div>
      <p style={{ margin: "8px 28px 0", fontSize: 12, lineHeight: 1.45, color: "var(--t5E6472, #5E6472)" }}>
        {t("Painting snaps to 15 minutes and saves when you let go. The last block of a day runs on until the first change of the next day.")}
      </p>
    </>
  );
}

// One block of a day row: a 44 px tall button around the 40 px bar.
function WeekBlock({ block, first, last, label, onClick }) {
  const radius = first && last ? "8px" : first ? "8px 2px 2px 8px" : last ? "2px 8px 8px 2px" : "2px";
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      style={{
        position: "absolute",
        top: -2,
        bottom: -2,
        left: `calc(${pct(block.start)}% + ${first ? 0 : 1}px)`,
        right: `calc(${100 - pct(block.end)}% + ${last ? 0 : 1}px)`,
        padding: 0,
        border: "none",
        background: "transparent",
        borderRadius: radius,
      }}
    >
      <span
        aria-hidden="true"
        style={{ position: "absolute", top: 2, bottom: 2, left: 0, right: 0, borderRadius: radius, background: program(block.key).bg }}
      />
    </button>
  );
}

// "Comfort · 10:00 – 16:00 · 6h 0m" over the row being painted.
function PaintTip({ paint, name }) {
  const center = Math.min(0.8, Math.max(0.2, (paint.from + paint.to) / 2 / 1440));
  const top = paint.day === 0 ? ROW + 6 : paint.day * (ROW + ROW_GAP) - 34;
  return (
    <div
      role="status"
      style={{
        position: "absolute",
        top,
        left: `calc(${LABEL}px + (100% - ${LABEL}px) * ${center})`,
        transform: "translateX(-50%)",
        padding: "6px 10px",
        borderRadius: 10,
        background: "var(--b17181C, #17181C)",
        color: "#FFFFFF",
        fontSize: 12,
        whiteSpace: "nowrap",
        pointerEvents: "none",
        zIndex: 3,
      }}
    >
      {t("{program} · {from} – {to} · {length}", {
        program: name,
        from: clock(paint.from),
        to: clock(paint.to),
        length: lengthText(paint.to - paint.from),
      })}
    </div>
  );
}
