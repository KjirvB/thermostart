// Edit or add a week block (#/schedule/block?day=D&start=S&end=E, or
// ?day=D&new=1). A bottom sheet over the day: program, start and end in
// 15-minute steps (the end may fall on the next day), and the days to apply
// it to. &from=week returns to the week painter instead of the day.
//
// Times are minutes from the day's 00:00; an end past 1440 is on the next day.
import React, { useEffect, useRef, useState } from "react";
import { t } from "../i18n.js";
import { useStore } from "../store.jsx";
import { dayBlocks, minuteOfDay, program, programAt, WEEK_MINUTES, weekday } from "../schedule.js";
import { dayName } from "../format.js";
import {
  applyBlock,
  clock,
  dayTitle,
  parseDay,
  programLabel,
  programName,
  programTemp,
  sameWeek,
  shortTemp,
  STEP,
  stepTime,
} from "../components/ScheduleParts.jsx";

const LAST_START = 1440 - STEP;
const MAX_LENGTH = 1440 - STEP;
// Design order, then Base.
const CHOICES = ["home", "comfort", "not_home", "anti_freeze", "pause"];

// The block from the link, or null for a new block (or a link that makes no sense).
function originalBlock(query, week, day) {
  if (query.new === "1") return null;
  const start = Number(query.start);
  const end = Number(query.end);
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  if (start < 0 || start >= 1440 || end <= start || end - start >= 1440) return null;
  const key = programAt(week, day * 1440 + start);
  const carried = start === 0 && dayBlocks(week, day)[0].carried;
  return { start, end, key, carried };
}

// The next whole hour from now on the clock that is still Base on that day,
// for an hour; else just the next hour.
function newBlockStart(week, day, nowMinute) {
  const first = Math.min(23, Math.floor(nowMinute / 60) + 1);
  const blocks = dayBlocks(week, day);
  const free = (h) => blocks.every((b) => b.end <= h * 60 || b.start >= h * 60 + 60 || b.key === "pause");
  for (let h = first; h <= 23; h++) if (free(h)) return h * 60;
  return first * 60;
}

export default function BlockEdit(props) {
  // A new link starts a fresh form.
  return <BlockForm key={JSON.stringify(props.route.query)} {...props} />;
}

function BlockForm({ route }) {
  const { model, actions, now } = useStore();
  const week = model.standard_week || [];
  const q = route.query;
  const today = weekday(now);
  const day = parseDay(q.day, today);
  const backTo = q.from === "week" ? "/schedule/week" : `/schedule?day=${day}`;

  const [orig] = useState(() => originalBlock(q, week, day));
  const [form, setForm] = useState(() => {
    if (orig) return { key: orig.key, start: orig.start, end: orig.end };
    const start = newBlockStart(week, day, minuteOfDay(now));
    return { key: "home", start, end: start + 60 };
  });
  const [apply, setApply] = useState("day");
  const dialog = useRef(null);

  const leave = () => window.location.replace(`#${backTo}`);

  useEffect(() => {
    if (dialog.current) dialog.current.focus();
    const onKey = (e) => e.key === "Escape" && leave();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const weekend = day >= 5;
  const days = apply === "all" ? [0, 1, 2, 3, 4, 5, 6] : apply === "group" ? (weekend ? [5, 6] : [0, 1, 2, 3, 4]) : [day];
  const length = form.end - form.start;
  const valid = length > 0 && length < 1440;
  const nextDay = (day + 1) % 7;

  // The week after the change (see applyBlock).
  const build = (remove) => applyBlock(week, { day, days, orig, block: remove ? null : form });

  const save = (next) => {
    if (!sameWeek(next, week)) actions.saveWeek(next).catch(() => {});
    leave();
  };

  const onSubmit = (e) => {
    e.preventDefault();
    if (valid) save(build(false));
  };

  // What fills a gap left by shortening the block: the program before it.
  const gapKey = orig ? programAt(week, (day * 1440 + orig.start - 1 + WEEK_MINUTES) % WEEK_MINUTES) : null;
  const lasts = { h: Math.floor(length / 60), m: length % 60 };
  let note;
  if (!valid) note = t("The end has to be after the start.");
  else if (form.end > 1440)
    note = t("Lasts {h} h {m} min. At the end, the next block's program takes over on {day}.", { ...lasts, day: dayName(nextDay) });
  else if (orig)
    note = t("Lasts {h} h {m} min. At the end, the next block's program takes over; if you leave a gap, it becomes {program}.", {
      ...lasts,
      program: programLabel(model, gapKey),
    });
  else note = t("Lasts {h} h {m} min. At the end, the next block's program takes over.", lasts);

  const setStart = (start) =>
    setForm((f) => ({ ...f, start, end: Math.min(f.end, start + MAX_LENGTH) }));
  const setEnd = (end) => setForm((f) => ({ ...f, end: Math.max(STEP, Math.min(f.start + MAX_LENGTH, end)) }));

  const times = [
    {
      label: t("Starts"),
      value: form.start,
      day: dayName(day),
      earlier: () => setStart(Math.max(0, stepTime(form.start, -1))),
      later: () => setStart(Math.min(LAST_START, stepTime(form.start, 1))),
      canEarlier: form.start > 0,
      canLater: form.start < LAST_START,
    },
    {
      label: t("Ends"),
      value: form.end,
      day: dayName(form.end > 1440 ? nextDay : day),
      earlier: () => setEnd(stepTime(form.end, -1)),
      later: () => setEnd(stepTime(form.end, 1)),
      canEarlier: form.end > STEP,
      canLater: form.end < form.start + MAX_LENGTH,
    },
  ];

  const title = orig ? t("Edit block · {day}", { day: dayName(day) }) : t("New block · {day}", { day: dayName(day) });

  return (
    <>
      <Backdrop week={week} day={day} today={today} />
      <div aria-hidden="true" style={{ position: "fixed", inset: 0, zIndex: 40, background: "rgba(23,24,28,0.45)" }} />

      <section
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ts-block-title"
        tabIndex={-1}
        style={{
          position: "fixed",
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 41,
          width: "100%",
          maxWidth: 480,
          maxHeight: "calc(100dvh - 24px)",
          margin: "0 auto",
          overflowY: "auto",
          boxSizing: "border-box",
          padding: "10px 24px calc(30px + var(--safe-bottom))",
          background: "var(--bFFFFFF, #FFFFFF)",
          borderRadius: "28px 28px 0 0",
          display: "flex",
          flexDirection: "column",
          outline: "none",
        }}
      >
        <div aria-hidden="true" style={{ alignSelf: "center", width: 40, height: 5, borderRadius: 3, background: "var(--bD6D9E0, #D6D9E0)" }} />
        <div style={{ marginTop: 14, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <h1 id="ts-block-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 600 }}>
            {title}
          </h1>
          <button
            type="button"
            aria-label={t("Close")}
            onClick={leave}
            style={{
              width: 44,
              height: 44,
              flexShrink: 0,
              borderRadius: "50%",
              border: "none",
              background: "var(--bF3F4F7, #F3F4F7)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" style={{ stroke: "var(--ss17181C, #17181C)" }} strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", flex: 1 }}>
          <div id="ts-block-program" style={{ marginTop: 14, fontSize: 13, color: "var(--t5E6472, #5E6472)" }}>
            {t("Program")}
          </div>
          <div
            role="radiogroup"
            aria-labelledby="ts-block-program"
            style={{ marginTop: 8, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}
          >
            {CHOICES.map((key) => {
              const on = form.key === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setForm((f) => ({ ...f, key }))}
                  style={{
                    height: 48,
                    padding: "0 14px",
                    borderRadius: 14,
                    fontSize: 14,
                    fontWeight: 600,
                    color: "var(--t17181C, #17181C)",
                    textAlign: "left",
                    background: program(key).bg,
                    border: on ? "2px solid var(--l17181C, #17181C)" : "2px solid transparent",
                  }}
                >
                  {programName(key)}{" "}
                  <span style={{ fontWeight: 400, color: "var(--t3A3F4B, #3A3F4B)" }}>{shortTemp(programTemp(model, key))}</span>
                </button>
              );
            })}
          </div>

          <div style={{ marginTop: 16, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
            {times.map((x) => (
              <div key={x.label} role="group" aria-label={x.label} style={{ padding: "10px 8px", borderRadius: 18, background: "var(--bF3F4F7, #F3F4F7)" }}>
                <div style={{ padding: "0 4px", fontSize: 12, color: "var(--t5E6472, #5E6472)" }}>{x.label}</div>
                <div style={{ marginTop: 6, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                  <StepButton label={t("{label} 15 minutes earlier", { label: x.label })} disabled={!x.canEarlier} onClick={x.earlier}>
                    −
                  </StepButton>
                  <span
                    aria-live="polite"
                    style={{ textAlign: "center", fontFamily: "var(--font-display)", fontSize: 20, fontWeight: 600, lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }}
                  >
                    {clock(x.value)}
                    <span style={{ display: "block", fontFamily: "var(--font-body)", fontSize: 11, fontWeight: 500, color: "var(--t5E6472, #5E6472)" }}>
                      {x.day}
                    </span>
                  </span>
                  <StepButton label={t("{label} 15 minutes later", { label: x.label })} disabled={!x.canLater} onClick={x.later}>
                    +
                  </StepButton>
                </div>
              </div>
            ))}
          </div>
          <div
            role="status"
            style={{
              marginTop: 10,
              fontSize: 13,
              lineHeight: 1.45,
              color: valid ? "var(--t3A3F4B, #3A3F4B)" : "var(--tB42318, #B42318)",
              fontWeight: valid ? 400 : 600,
            }}
          >
            {note}
          </div>

          <div id="ts-block-apply" style={{ marginTop: 12, fontSize: 13, color: "var(--t5E6472, #5E6472)" }}>
            {t("Apply to")}
          </div>
          <div
            role="radiogroup"
            aria-labelledby="ts-block-apply"
            style={{
              marginTop: 6,
              display: "grid",
              gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              padding: 4,
              background: "var(--bF3F4F7, #F3F4F7)",
              borderRadius: 14,
            }}
          >
            {[
              { value: "day", label: t("This day") },
              { value: "group", label: weekend ? t("Weekend") : t("Weekdays") },
              { value: "all", label: t("Every day") },
            ].map((o) => {
              const on = o.value === apply;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setApply(o.value)}
                  style={{
                    height: 44,
                    border: "none",
                    borderRadius: 10,
                    fontSize: 13,
                    fontWeight: 500,
                    background: on ? "var(--bFFFFFF, #FFFFFF)" : "transparent",
                    color: on ? "var(--t17181C, #17181C)" : "var(--t3A3F4B, #3A3F4B)",
                    boxShadow: on ? "0 1px 2px rgba(23,24,28,0.12)" : "none",
                  }}
                >
                  {o.label}
                </button>
              );
            })}
          </div>

          <div style={{ marginTop: "auto", paddingTop: 20, display: "flex", gap: 8 }}>
            {orig && !orig.carried ? (
              <button
                type="button"
                onClick={() => save(build(true))}
                style={{
                  height: 52,
                  padding: "0 12px",
                  borderRadius: 16,
                  border: "none",
                  background: "transparent",
                  color: "var(--tB42318, #B42318)",
                  fontSize: 14,
                  fontWeight: 600,
                }}
              >
                {t("Remove")}
              </button>
            ) : null}
            <button
              type="button"
              onClick={leave}
              style={{
                flex: 1,
                height: 52,
                borderRadius: 16,
                border: "1px solid var(--lD6D9E0, #D6D9E0)",
                background: "transparent",
                color: "var(--t17181C, #17181C)",
                fontSize: 14,
                fontWeight: 500,
              }}
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              disabled={!valid}
              style={{
                flex: 1,
                height: 52,
                borderRadius: 16,
                border: "none",
                fontSize: 14,
                fontWeight: 600,
                opacity: 1,
                background: valid ? "var(--b17181C, #17181C)" : "var(--bD6D9E0, #D6D9E0)",
                color: valid ? "#FFFFFF" : "var(--t5E6472, #5E6472)",
              }}
            >
              {t("Save")}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}

function StepButton({ label, disabled, onClick, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 44,
        height: 44,
        flexShrink: 0,
        borderRadius: "50%",
        border: "none",
        background: "var(--bFFFFFF, #FFFFFF)",
        color: "var(--t17181C, #17181C)",
        fontSize: 20,
      }}
    >
      {children}
    </button>
  );
}

// The day under the sheet, for context only.
function Backdrop({ week, day, today }) {
  const blocks = dayBlocks(week, day);
  return (
    <div aria-hidden="true" className="ts-header">
      <div style={{ fontSize: 13, color: "var(--t5E6472, #5E6472)" }}>{dayTitle(day, today)}</div>
      <div style={{ marginTop: 2, fontFamily: "var(--font-display)", fontSize: 26, fontWeight: 600 }}>{t("Schedule")}</div>
      <div style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 4, height: 480 }}>
        {blocks.map((b, i) => (
          <div key={i} style={{ flex: `${b.end - b.start} 1 0`, minHeight: 4, borderRadius: 14, background: program(b.key).bg }} />
        ))}
      </div>
    </div>
  );
}
