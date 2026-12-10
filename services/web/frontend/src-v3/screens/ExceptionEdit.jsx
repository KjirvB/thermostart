// Exception editor (#/agenda/edit). ?index=N edits model.exceptions[N];
// without it a new one is added, on the day of ?date=YYYY-MM-DD if given.
// Design: NewException.dc.html (new, edit, end before start).
import React, { useRef, useState } from "react";
import { t } from "../i18n.js";
import { useStore } from "../store.jsx";
import { Confirm, Header, navigate } from "../components/ui.jsx";
import { hhmm } from "../format.js";
import { DAY_MS, excEnd, excStart, makeException, PROGRAMS, startOfDay } from "../schedule.js";
import { AgendaPickerField } from "../components/AgendaField.jsx";
import {
  dateLabel,
  dayLabel,
  defaultRange,
  endParts,
  excName,
  isoDate,
  overlapping,
  parseIsoDate,
  parseTime,
  programLabel,
  quickStarts,
  rangeLabel,
  tempLabel,
} from "../components/AgendaUtil.js";

const NAME_MAX = 40;
const TEXT = "var(--t17181C, #17181C)";
const SOFT = "var(--t3A3F4B, #3A3F4B)";
const MUTED = "var(--t5E6472, #5E6472)";
const PAGE = {
  display: "flex",
  flexDirection: "column",
  minHeight: "100dvh",
  marginBottom: -24, // covers the bottom padding of .ts-main
  paddingBottom: "calc(30px + var(--safe-bottom))",
  background: "var(--bFFFFFF, #FFFFFF)",
};

export default function ExceptionEdit({ route }) {
  const query = route?.query || {};
  // A fresh form for every exception or day opened.
  return <EditorRoute key={`${query.index ?? ""}|${query.date ?? ""}`} query={query} />;
}

function EditorRoute({ query }) {
  const { model } = useStore();
  const index = query.index === undefined ? null : /^\d+$/.test(query.index) ? Number(query.index) : -1;
  // The exception as it was when opened: saving or deleting changes the list
  // before the route moves on.
  const [original] = useState(() => (index === null ? null : (model.exceptions || [])[index] || null));
  if (index !== null && !original) return <NotFound />;
  return <ExceptionForm index={index} original={original} date={query.date} />;
}

function NotFound() {
  return (
    <>
      <Header back="/agenda" backLabel={t("Agenda")} title={t("Edit exception")} />
      <section className="ts-card" role="alert">
        <p style={{ margin: 0, fontSize: 14 }}>{t("This exception no longer exists.")}</p>
        <a className="ts-btn block" href="#/agenda" style={{ marginTop: 12 }}>
          {t("Back to the agenda")}
        </a>
      </section>
    </>
  );
}

const timeOfDay = (ms) => ms - startOfDay(ms);
// The day the end is shown on: an end at midnight shows as 24:00 the day before.
const endDayStart = (end) => startOfDay(endParts(end).day);

function ExceptionForm({ index, original, date }) {
  const { model, now, actions, toast } = useStore();
  const editing = original !== null;
  const [presets] = useState(() => quickStarts(now));
  const [form, setForm] = useState(() => {
    if (editing) {
      return {
        name: original.description ? String(original.description) : "",
        key: original.temperature,
        start: excStart(original),
        end: excEnd(original),
        preset: null,
      };
    }
    const day = parseIsoDate(date) ?? startOfDay(now) + DAY_MS;
    return { name: "", key: "home", ...defaultRange(day, now), preset: null };
  });
  const [askDelete, setAskDelete] = useState(false);

  const valid = form.end > form.start;
  const list = model.exceptions || [];

  // ── changes ──

  const pickPreset = (q) =>
    setForm((f) => {
      // A preset fills the name unless the user typed their own.
      const own = f.name.trim() && !presets.some((p) => t(p.name) === f.name);
      return { ...f, name: own ? f.name : t(q.name), key: q.key, start: q.start, end: q.end, preset: q.id };
    });

  // A new start date moves the whole exception.
  const setStartDate = (value) => {
    const day = parseIsoDate(value);
    if (day === null) return;
    setForm((f) => {
      const start = day + timeOfDay(f.start);
      return { ...f, start, end: f.end + (start - f.start), preset: null };
    });
  };

  // A new start time keeps the end, unless the end would come first: then it
  // keeps the length.
  const setStartTime = (value) => {
    const time = parseTime(value);
    if (time === null) return;
    setForm((f) => {
      const start = startOfDay(f.start) + time;
      return { ...f, start, end: f.end > start ? f.end : f.end + (start - f.start), preset: null };
    });
  };

  const setEndDate = (value) => {
    const day = parseIsoDate(value);
    if (day === null) return;
    setForm((f) => ({ ...f, end: day + (f.end - endDayStart(f.end)), preset: null }));
  };

  const setEndTime = (value) => {
    const time = parseTime(value);
    if (time === null) return;
    setForm((f) => ({ ...f, end: endDayStart(f.end) + time, preset: null }));
  };

  // Where the opened exception is in the list now (it may have moved).
  const currentIndex = (items) => {
    const same = (x) => JSON.stringify(x) === JSON.stringify(original);
    if (items[index] && same(items[index])) return index;
    return items.findIndex(same);
  };

  const save = () => {
    if (!valid) return;
    const e = makeException(form.start, form.end, form.key, form.name.trim());
    let next;
    if (editing) {
      const at = currentIndex(list);
      if (at < 0) {
        toast(t("This exception was changed somewhere else. Open it again to edit it."), "error");
        navigate("/agenda");
        return;
      }
      next = list.map((x, i) => (i === at ? e : x));
    } else {
      next = [...list, e];
    }
    actions.saveExceptions(next).catch(() => {});
    navigate("/agenda");
  };

  const remove = () => {
    setAskDelete(false);
    const at = currentIndex(list);
    if (at >= 0) actions.saveExceptions(list.filter((_, i) => i !== at)).catch(() => {});
    navigate("/agenda");
  };

  // ── what it will do ──

  const end = endParts(form.end);
  let summary;
  if (!valid) summary = t("The end has to be after the start.");
  else if (form.end <= now) summary = t("This time is already over, so it won't change the heating.");
  else summary = describe(form, model, now);

  // The first exception in the list wins where two overlap (as on the server).
  const selfIndex = editing ? index : list.length;
  const overlaps = valid ? overlapping(list, form.start, form.end, selfIndex) : [];

  return (
    <div style={PAGE}>
      <header
        className="ts-header"
        style={{ paddingLeft: 16, paddingRight: 16, display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center" }}
      >
        <a
          href="#/agenda"
          style={{
            justifySelf: "start",
            height: 44,
            padding: "0 8px",
            display: "flex",
            alignItems: "center",
            fontSize: 15,
            fontWeight: 500,
            textDecoration: "none",
          }}
        >
          {t("Cancel")}
        </a>
        <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: 17, fontWeight: 600, textAlign: "center" }}>
          {editing ? t("Edit exception") : t("New exception")}
        </h1>
        <span />
      </header>

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        style={{ flex: 1, display: "flex", flexDirection: "column" }}
      >
        {editing ? null : (
          <section style={{ padding: "14px 0 0" }}>
            <div id="ex-quick" style={{ padding: "0 24px", fontSize: 13, color: MUTED }}>
              {t("Quick start")}
            </div>
            <div
              role="group"
              aria-labelledby="ex-quick"
              style={{ marginTop: 8, padding: "0 24px", display: "flex", gap: 8, overflowX: "auto", scrollbarWidth: "none" }}
            >
              {presets.map((q) => {
                const on = form.preset === q.id;
                return (
                  <button
                    key={q.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pickPreset(q)}
                    style={{
                      flexShrink: 0,
                      whiteSpace: "nowrap",
                      height: 44,
                      padding: "0 14px",
                      borderRadius: 22,
                      fontSize: 13,
                      fontWeight: 600,
                      border: on ? "none" : "1px solid var(--lD6D9E0, #D6D9E0)",
                      background: on ? "var(--b17181C, #17181C)" : "var(--bFFFFFF, #FFFFFF)",
                      color: on ? "#FFFFFF" : TEXT,
                    }}
                  >
                    {t(q.label)}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <section style={{ padding: "14px 24px 0" }}>
          <label htmlFor="ex-name" style={{ fontSize: 13, color: MUTED }}>
            {t("Name (optional)")}
          </label>
          <input
            id="ex-name"
            type="text"
            value={form.name}
            maxLength={NAME_MAX}
            autoComplete="off"
            placeholder={t("e.g. Christmas at the parents")}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            style={{
              display: "block",
              marginTop: 8,
              width: "100%",
              height: 48,
              padding: "0 14px",
              borderRadius: 14,
              border: "1px solid var(--lD6D9E0, #D6D9E0)",
              background: "var(--bF3F4F7, #F3F4F7)",
              fontSize: 15,
              color: TEXT,
            }}
          />
        </section>

        <section style={{ padding: "14px 24px 0" }}>
          <div id="ex-program" style={{ fontSize: 13, color: MUTED }}>
            {t("Temperature")}
          </div>
          <ProgramChoice model={model} value={form.key} labelId="ex-program" onChange={(key) => setForm((f) => ({ ...f, key }))} />
        </section>

        <section style={{ margin: "14px 24px 0", borderRadius: 18, background: "var(--bF3F4F7, #F3F4F7)" }}>
          <TimeRow label={t("Starts")} divider>
            <AgendaPickerField
              type="date"
              label={t("Start date")}
              value={isoDate(form.start)}
              display={dayLabel(form.start, now)}
              onChange={setStartDate}
            />
            <AgendaPickerField
              type="time"
              label={t("Start time")}
              value={hhmm(form.start)}
              display={hhmm(form.start)}
              onChange={setStartTime}
              strong
            />
          </TimeRow>
          <TimeRow label={t("Ends")}>
            <AgendaPickerField
              type="date"
              label={t("End date")}
              value={isoDate(end.day)}
              display={dayLabel(end.day, now)}
              onChange={setEndDate}
            />
            <AgendaPickerField
              type="time"
              label={t("End time")}
              value={hhmm(form.end)}
              display={end.time}
              onChange={setEndTime}
              invalid={!valid}
              strong
            />
          </TimeRow>
        </section>

        <p
          role="status"
          style={{
            margin: "14px 24px 0",
            fontSize: 14,
            lineHeight: 1.5,
            color: valid ? SOFT : "var(--tB42318, #B42318)",
            fontWeight: valid ? 400 : 600,
          }}
        >
          {summary}
        </p>

        {overlaps.length ? (
          <div className="ts-alert warn" aria-live="polite" style={{ margin: "10px 24px 0" }}>
            {overlaps.map((x) => {
              const vars = { name: excName(x.e), when: rangeLabel(excStart(x.e), excEnd(x.e), now) };
              return (
                <p key={x.index} style={{ margin: 0 }}>
                  {x.index < selfIndex
                    ? t("Overlaps with “{name}” ({when}). Where they overlap, “{name}” counts: it was added first.", vars)
                    : t("Overlaps with “{name}” ({when}). Where they overlap, this one counts: it was added first.", vars)}
                </p>
              );
            })}
          </div>
        ) : null}

        <div style={{ marginTop: "auto", paddingTop: 24, paddingLeft: 24, paddingRight: 24, display: "flex", gap: 8 }}>
          {editing ? (
            <button
              type="button"
              onClick={() => setAskDelete(true)}
              style={{
                height: 54,
                padding: "0 14px",
                borderRadius: 16,
                border: "none",
                background: "transparent",
                color: "var(--tB42318, #B42318)",
                fontSize: 15,
                fontWeight: 600,
              }}
            >
              {t("Delete")}
            </button>
          ) : null}
          <button
            type="submit"
            disabled={!valid}
            style={{
              flex: 1,
              height: 54,
              borderRadius: 16,
              border: "none",
              fontSize: 15,
              fontWeight: 600,
              opacity: 1,
              background: valid ? "var(--b17181C, #17181C)" : "var(--bD6D9E0, #D6D9E0)",
              color: valid ? "#FFFFFF" : MUTED,
            }}
          >
            {editing ? t("Save") : t("Add to agenda")}
          </button>
        </div>
      </form>

      {editing ? (
        <Confirm
          open={askDelete}
          title={t("Delete this exception?")}
          body={t("“{name}” ({when}) is taken off the agenda.", {
            name: excName(original),
            when: rangeLabel(excStart(original), excEnd(original), now),
          })}
          confirmLabel={t("Delete")}
          danger
          onConfirm={remove}
          onCancel={() => setAskDelete(false)}
        />
      ) : null}
    </div>
  );
}

// "Today from 09:00 to 17:00, the house keeps Comfort 19°. Then the schedule carries on."
function describe(form, model, now) {
  const end = endParts(form.end);
  const startDay = startOfDay(form.start);
  const vars = { start: hhmm(form.start), end: end.time };
  let when;
  if (startOfDay(end.day) === startDay) {
    const diff = Math.round((startDay - startOfDay(now)) / DAY_MS);
    if (diff === 0) when = t("Today from {start} to {end}", vars);
    else if (diff === 1) when = t("Tomorrow from {start} to {end}", vars);
    else when = t("On {date} from {start} to {end}", { ...vars, date: dateLabel(form.start, now) });
  } else {
    when = t("From {date} {start} until {endDate} {end}", {
      ...vars,
      date: dayLabel(form.start, now, true),
      endDate: dayLabel(end.day, now, true),
    });
  }
  return t("{when}, the house keeps {program}. Then the schedule carries on.", { when, program: programLabel(model, form.key) });
}

function TimeRow({ label, divider = false, children }) {
  return (
    <div
      style={{
        minHeight: 56,
        padding: "0 8px 0 16px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        borderBottom: divider ? "1px solid var(--lE1E4EA, #E1E4EA)" : undefined,
      }}
    >
      <span style={{ fontSize: 14, color: SOFT }}>{label}</span>
      <div style={{ display: "flex", gap: 6 }}>{children}</div>
    </div>
  );
}

// The five programs as a radio group (arrow keys move the choice).
function ProgramChoice({ model, value, labelId, onChange }) {
  const refs = useRef([]);
  const current = PROGRAMS.findIndex((p) => p.key === value);

  const onKeyDown = (e) => {
    const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!delta) return;
    e.preventDefault();
    const next = (Math.max(current, 0) + delta + PROGRAMS.length) % PROGRAMS.length;
    onChange(PROGRAMS[next].key);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      onKeyDown={onKeyDown}
      style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 8 }}
    >
      {PROGRAMS.map((p, i) => {
        const on = p.key === value;
        return (
          <button
            key={p.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on || (current < 0 && i === 0) ? 0 : -1}
            onClick={() => onChange(p.key)}
            style={{
              height: 44,
              padding: "0 14px",
              borderRadius: 14,
              fontSize: 14,
              fontWeight: 600,
              color: TEXT,
              background: p.bg,
              border: on ? "2px solid var(--l17181C, #17181C)" : "2px solid transparent",
            }}
          >
            {t(p.name)} <span style={{ fontWeight: 400, color: SOFT }}>{tempLabel(model.predefined_temperatures?.[p.key])}</span>
          </button>
        );
      })}
    </div>
  );
}
