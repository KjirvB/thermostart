// Agenda: the month calendar with exception days marked, and the panel of the
// tapped day (its week blocks with exceptions laid over them).
import React from "react";
import { t } from "../../src/lib/i18n.js";
import { cap, dayShort, minutesToHhmm, MONTHS } from "../../src/lib/format.js";
import { DAY_MS, dayRows, program, startOfDay, weekday } from "../../src/lib/schedule.js";
import { carriedNote, daysInMonth, effectiveExceptions, exceptionDays, longDayLabel, MINUTE, programLabel } from "../../src/lib/agenda.js";

const MUTED = "var(--t5E6472, #5E6472)";

// year, month (0-based): the month shown. selected: fake-UTC ms of the
// selected day. onMonth(delta) moves the month, onSelect(dayMs) picks a day.
export function AgendaCalendar({ year, month, selected, now, exceptions, onMonth, onSelect }) {
  const first = Date.UTC(year, month, 1);
  const count = daysInMonth(year, month);
  const blanks = weekday(first);
  const marked = exceptionDays(exceptions, year, month);
  const today = startOfDay(now);
  const title = `${t(MONTHS[month])} ${year}`;

  const navButton = {
    width: 44,
    height: 44,
    border: "none",
    borderRadius: 12,
    background: "transparent",
    fontSize: 20,
    color: "var(--t17181C, #17181C)",
  };

  const days = [];
  for (let d = 1; d <= count; d++) {
    const ms = first + (d - 1) * DAY_MS;
    const isToday = ms === today;
    const isSelected = ms === selected;
    const has = marked.has(d);
    const label = [
      longDayLabel(ms, now),
      isToday ? t("today") : null,
      has ? t("has an exception") : null,
    ]
      .filter(Boolean)
      .join(", ");
    days.push(
      <button
        key={d}
        type="button"
        aria-label={label}
        aria-pressed={isSelected}
        aria-current={isToday ? "date" : undefined}
        onClick={() => onSelect(ms)}
        style={{
          height: 44,
          minWidth: 0,
          padding: 0,
          borderRadius: 12,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 2,
          fontSize: 13,
          fontFamily: "inherit",
          background: isToday ? "var(--b17181C, #17181C)" : "transparent",
          color: isToday ? "#FFFFFF" : "var(--t17181C, #17181C)",
          fontWeight: isToday ? 700 : 400,
          border: isSelected ? "2px solid var(--lC2410C, #C2410C)" : "2px solid transparent",
        }}
      >
        {d}
        <span
          aria-hidden="true"
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: has ? (isToday ? "#FFFFFF" : "var(--t17181C, #17181C)") : "transparent",
          }}
        />
      </button>
    );
  }

  return (
    <>
      <section
        aria-label={title}
        style={{ margin: "14px 16px 0", padding: "12px 12px 10px", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 24 }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <button type="button" aria-label={t("Previous month")} onClick={() => onMonth(-1)} style={navButton}>
            ‹
          </button>
          <h2 aria-live="polite" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            {title}
          </h2>
          <button type="button" aria-label={t("Next month")} onClick={() => onMonth(1)} style={navButton}>
            ›
          </button>
        </div>
        <div
          aria-hidden="true"
          style={{
            marginTop: 4,
            display: "grid",
            gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
            textAlign: "center",
            fontSize: 11,
            color: MUTED,
          }}
        >
          {[0, 1, 2, 3, 4, 5, 6].map((d) => (
            <span key={d}>{dayShort(d)}</span>
          ))}
        </div>
        <div style={{ marginTop: 4, display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 2 }}>
          {Array.from({ length: blanks }, (_, i) => (
            <span key={`b${i}`} aria-hidden="true" />
          ))}
          {days}
        </div>
      </section>
      <div
        aria-hidden="true"
        style={{ margin: "6px 28px 0", display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: MUTED }}
      >
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--t17181C, #17181C)" }} />
        {t("has an exception")}
      </div>
    </>
  );
}

// One day: a 24-hour bar and a row per block. Exceptions are striped in the
// bar and bold in the list.
export function AgendaDay({ model, dayMs, now }) {
  const rows = dayRows({ ...model, exceptions: effectiveExceptions(model.exceptions) }, dayMs);
  const isToday = dayMs === startOfDay(now);
  const title = cap(isToday ? `${longDayLabel(dayMs, now)} · ${t("today")}` : longDayLabel(dayMs, now));
  const span = (ms) => (ms - dayMs) / MINUTE;
  const note = carriedNote(model, dayMs);

  return (
    <section
      aria-label={title}
      style={{ margin: "12px 16px 0", padding: "14px 16px", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 24 }}
    >
      <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{title}</h2>
      <div
        aria-hidden="true"
        style={{
          position: "relative",
          marginTop: 10,
          height: 24,
          borderRadius: 8,
          overflow: "hidden",
          background: "var(--bE3DEFC, #E3DEFC)",
        }}
      >
        {rows.map((r) => {
          const p = program(r.key);
          const exception = r.kind === "exception";
          return (
            <div
              key={`${r.start}-${r.kind}`}
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${((span(r.start) / 1440) * 100).toFixed(2)}%`,
                width: `${(((r.end - r.start) / MINUTE / 1440) * 100).toFixed(2)}%`,
                background: exception ? `repeating-linear-gradient(135deg, ${p.bg} 0 4px, ${p.color} 4px 6px)` : p.bg,
                boxShadow: exception ? "inset 0 0 0 2px var(--t17181C, #17181C)" : undefined,
              }}
            />
          );
        })}
      </div>
      <div
        aria-hidden="true"
        style={{ marginTop: 4, display: "flex", justifyContent: "space-between", fontSize: 11, color: MUTED }}
      >
        {["00", "06", "12", "18", "24"].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
      <ul style={{ margin: "8px 0 0", padding: 0, listStyle: "none", fontSize: 13 }}>
        {rows.map((r) => {
          const exception = r.kind === "exception";
          let text = programLabel(model, r.key);
          if (exception) {
            const name = r.exception.description ? String(r.exception.description).trim() : "";
            text += ` · ${name ? t("agenda: {name}", { name }) : t("agenda")}`;
          } else if (r.carried && note) {
            text += ` · ${note}`;
          }
          return (
            <li key={`${r.start}-${r.kind}`} style={{ minHeight: 26, display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 94, flexShrink: 0, color: MUTED }}>
                {minutesToHhmm(span(r.start))}–{minutesToHhmm(span(r.end))}
              </span>
              <span
                aria-hidden="true"
                style={{ width: 10, height: 10, flexShrink: 0, borderRadius: 3, background: program(r.key).color }}
              />
              <span style={{ flex: 1, minWidth: 0, fontWeight: exception ? 600 : undefined }}>{text}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
