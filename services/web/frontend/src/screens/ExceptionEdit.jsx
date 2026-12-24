// The exception editor. ?index=N edits model.exceptions[N]; without it a new
// one is added, on the day of ?date=YYYY-MM-DD if given.
import React, { useState } from "react";
import { Confirm, Icon, ProgramPick } from "../components/ui.jsx";
import {
  dateLabel,
  dayLabel,
  defaultRange,
  endParts,
  excName,
  HOUR,
  isoDate,
  MINUTE,
  overlapping,
  parseIsoDate,
  quickStarts,
  rangeLabel,
} from "../lib/agenda.js";
import { programLabel } from "../lib/blocks.js";
import { pad } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { DAY_MS, excEnd, excStart, makeException, startOfDay } from "../lib/schedule.js";
import { replace } from "../router.js";
import { useStore } from "../store.jsx";

const timeOfDay = (ms) => ms - startOfDay(ms);
const leave = () => replace("/agenda");

export default function ExceptionEdit({ route }) {
  const { index, date } = route.query;
  return <Editor key={`${index}|${date}`} index={index} date={date} />;
}

function Editor({ index, date }) {
  const { model, now, actions, toast } = useStore();
  const list = model.exceptions || [];
  const editing = index !== undefined;
  // As it was when opened: saving changes the list before the page closes.
  const [original] = useState(() => (editing ? list[Number(index)] || null : null));
  const [presets] = useState(() => quickStarts(now));
  const [form, setForm] = useState(() => {
    if (original) {
      return { name: String(original.description || ""), key: original.temperature, start: excStart(original), end: excEnd(original), preset: null };
    }
    const day = parseIsoDate(date) ?? startOfDay(now) + DAY_MS;
    return { name: "", key: "home", ...defaultRange(day, now), preset: null };
  });
  const [asking, setAsking] = useState(false);
  const title = editing ? t("Edit exception") : t("New exception");

  const header = (
    <header className="row between" style={{ paddingTop: 14 }}>
      <div>
        <p className="lab">{t("Agenda")}</p>
        <h1 className="d" style={{ marginTop: 2, fontSize: 26 }}>
          {title}
        </h1>
      </div>
      <a className="round close" href="#/agenda" aria-label={t("Close")}>
        <Icon name="close" size={18} />
      </a>
    </header>
  );
  if (editing && !original) {
    return (
      <div className="stack">
        {header}
        <p className="note">{t("This exception no longer exists.")}</p>
      </div>
    );
  }

  const set = (patch) => setForm((f) => ({ ...f, preset: null, ...patch }));
  const { start, end } = form;
  const valid = end > start;

  // A quick start fills in the name too, unless the user typed their own.
  const pickPreset = (q) => {
    const own = form.name.trim() && !presets.some((p) => t(p.name) === form.name);
    setForm({ name: own ? form.name : t(q.name), key: q.key, start: q.start, end: q.end, preset: q.id });
  };
  // Another start date moves the whole exception; another start time keeps the
  // end, unless that would come first.
  const setStartDate = (day) => set({ start: day + timeOfDay(start), end: end + day - startOfDay(start) });
  const setStartTime = (time) => {
    const next = startOfDay(start) + time;
    set({ start: next, end: end > next ? end : end + next - start });
  };

  // Where it is in the list now: another device may have changed the list.
  const position = () => {
    const text = JSON.stringify(original);
    if (JSON.stringify(list[Number(index)]) === text) return Number(index);
    return list.findIndex((e) => JSON.stringify(e) === text);
  };
  const store = (e) => {
    if (!editing) actions.saveExceptions([...list, e]);
    else {
      const at = position();
      if (at < 0) toast(t("This exception was changed somewhere else. Open it again to edit it."), { error: true });
      else actions.saveExceptions(list.flatMap((x, i) => (i === at ? (e ? [e] : []) : [x])));
    }
    leave();
  };

  // Where two overlap, the first in the list counts (as on the server).
  const self = editing ? Number(index) : list.length;
  const overlaps = valid ? overlapping(list, start, end, self) : [];

  let summary = t("The end has to be after the start.");
  if (valid && end <= now) summary = t("Already over: no effect on the heating.");
  else if (valid) {
    const last = endParts(end);
    const until = startOfDay(last.day) === startOfDay(start) ? last.time : `${dayLabel(last.day, now, true)} ${last.time}`;
    summary = t("Holds {program} until {time}, then the schedule takes over again.", { program: programLabel(model, form.key), time: until });
  }

  return (
    <form
      className="stack"
      style={{ gap: 18, paddingBottom: 12 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) store(makeException(start, end, form.key, form.name.trim()));
      }}
    >
      {header}
      {editing ? null : (
        <section>
          <h2 className="lab" style={{ marginBottom: 8 }}>
            {t("Quick start")}
          </h2>
          <div className="chips">
            {presets.map((q) => (
              <button
                key={q.id}
                type="button"
                className={`btn${form.preset === q.id ? " primary" : ""}`}
                aria-pressed={form.preset === q.id}
                onClick={() => pickPreset(q)}
              >
                {t(q.label)}
              </button>
            ))}
          </div>
        </section>
      )}
      <label className="field">
        <span className="lab">{t("Name (optional)")}</span>
        <input type="text" value={form.name} maxLength={40} autoComplete="off" onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <section>
        <h2 className="lab" style={{ marginBottom: 8 }}>
          {t("Temperature")}
        </h2>
        <ProgramPick value={form.key} onChange={(key) => set({ key })} />
      </section>
      <section className="card stack" style={{ gap: 8, padding: "10px 12px" }}>
        <div className="when">
          <span className="lab">{t("Starts")}</span>
          <DateBox label={t("Start date")} value={start} now={now} onChange={setStartDate} />
          <TimeBox label={t("Start time")} value={timeOfDay(start)} onChange={setStartTime} />
        </div>
        <div className="when">
          <span className="lab">{t("Ends")}</span>
          <DateBox label={t("End date")} value={end} now={now} onChange={(day) => set({ end: day + timeOfDay(end) })} />
          <TimeBox label={t("End time")} value={timeOfDay(end)} onChange={(time) => set({ end: startOfDay(end) + time })} />
        </div>
      </section>
      <p role="status" style={{ fontSize: 14, lineHeight: 1.45, color: valid ? "var(--ink-2)" : "var(--bad)" }}>
        {summary}
      </p>
      {overlaps.map(({ e, index: i }) => {
        const words = { name: excName(e), when: rangeLabel(excStart(e), excEnd(e), now) };
        return (
          <p key={i} className="alert warn">
            {i < self
              ? t("Overlaps “{name}” ({when}), which counts there: added first.", words)
              : t("Overlaps “{name}” ({when}). This one counts there: added first.", words)}
          </p>
        );
      })}
      <div className="row" style={{ gap: 10 }}>
        {editing ? (
          <button type="button" className="btn big danger" onClick={() => setAsking(true)}>
            {t("Delete")}
          </button>
        ) : null}
        <button type="submit" className="btn big primary grow" disabled={!valid}>
          {editing ? t("Save") : t("Add to agenda")}
        </button>
      </div>
      {asking ? (
        <Confirm
          title={t("Delete this exception?")}
          body={t("“{name}” ({when}) is taken off the agenda.", {
            name: excName(original),
            when: rangeLabel(excStart(original), excEnd(original), now),
          })}
          action={t("Delete")}
          onClose={() => setAsking(false)}
          onConfirm={() => store(null)}
        />
      ) : null}
    </form>
  );
}

// Browsers write dates and times in their own language ("12/25/2026, 6:00 PM"),
// not the app's. So the date is our text with the browser's input, invisible,
// on top (it opens the calendar), and the time is two lists.
function DateBox({ label, value, now, onChange }) {
  // While someone types, the browser reports half-filled values: those stay in
  // the box and only a complete one goes to the form.
  const [text, setText] = useState(null);
  return (
    <span className="datebox">
      <span aria-hidden="true">{dateLabel(value, now)}</span>
      <Icon name="schedule" size={16} />
      <input
        type="date"
        aria-label={label}
        value={text ?? isoDate(value)}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker();
          } catch {
            // Not supported: typing still works.
          }
        }}
        onChange={(e) => {
          setText(e.target.value);
          const day = parseIsoDate(e.target.value);
          if (day !== null) onChange(day);
        }}
        onBlur={() => setText(null)}
      />
    </span>
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const FIVES = Array.from({ length: 12 }, (_, i) => i * 5);

// value: ms after midnight
function TimeBox({ label, value, onChange }) {
  const hour = Math.floor(value / HOUR);
  const minute = Math.floor((value % HOUR) / MINUTE);
  const minutes = FIVES.includes(minute) ? FIVES : [...FIVES, minute].sort((a, b) => a - b);
  const list = (name, current, options, change) => (
    <select aria-label={`${label}, ${name}`} value={current} onChange={(e) => change(Number(e.target.value))}>
      {options.map((n) => (
        <option key={n} value={n}>
          {pad(n)}
        </option>
      ))}
    </select>
  );
  return (
    <span className="timepick">
      {list(t("hours"), hour, HOURS, (h) => onChange(h * HOUR + minute * MINUTE))}
      <span aria-hidden="true">:</span>
      {list(t("minutes"), minute, minutes, (m) => onChange(hour * HOUR + m * MINUTE))}
    </span>
  );
}
