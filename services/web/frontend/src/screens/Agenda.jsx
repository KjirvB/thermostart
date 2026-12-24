// Agenda: one-off changes to the schedule. A month to pick a day in, that day
// laid out, and the exceptions running now, coming up and past.
import React, { useState } from "react";
import { Confirm, Head, Icon, soft, strong, Swatch } from "../components/ui.jsx";
import { carriedNote, dateLabel, daysInMonth, excName, exceptionDays, isoDate, leftLabel, longDayLabel, MINUTE, rangeLabel } from "../lib/agenda.js";
import { programLabel } from "../lib/blocks.js";
import { cap, dayShort, minutesToHhmm, MONTHS } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { activeException, DAY_MS, dayRows, excEnd, excStart, scheduledAt, splitExceptions, startOfDay, toExcTime, weekday } from "../lib/schedule.js";
import { useStore } from "../store.jsx";

const PAST_LIMIT = 5;
const editHref = (index) => `#/agenda/edit?index=${index}`;

export default function Agenda() {
  const { model, now, actions } = useStore();
  const today = startOfDay(now);
  const [picked, setPicked] = useState(null); // the day tapped
  const exceptions = model.exceptions || [];
  const { now: running, upcoming, past } = splitExceptions(exceptions, now);
  const winner = activeException(exceptions, now);

  // The end becomes now; one that only just started is taken out.
  const endNow = (index) => {
    const end = Math.floor(now / MINUTE) * MINUTE;
    const next = exceptions.flatMap((e, i) => {
      if (i !== index) return [e];
      return end > excStart(e) ? [{ ...e, end: toExcTime(end, true) }] : [];
    });
    actions.saveExceptions(next);
  };

  const newDay = picked !== null && picked >= today ? `?date=${isoDate(picked)}` : "";
  return (
    <div className="stack">
      <Head eyebrow={t("One-off changes")} title={t("Agenda")}>
        <a className="btn primary" href={`#/agenda/edit${newDay}`}>
          {t("New")}
        </a>
      </Head>
      <Month selected={picked ?? today} onSelect={setPicked} />
      <Day day={picked ?? today} />

      {running.length ? (
        <section>
          <h2 className="h2" style={{ margin: "6px 0 10px" }}>
            {t("Now")}
          </h2>
          <div className="stack">
            {running.map(({ e, index, start, end }) => (
              <article key={index} className="card" style={{ background: soft(e.temperature) }}>
                <div className="row between">
                  <h3 className="d" style={{ margin: 0, fontSize: 18 }}>
                    {excName(e)}
                  </h3>
                  <span className="m" style={{ fontSize: 12 }}>
                    {programLabel(model, e.temperature)}
                  </span>
                </div>
                <p style={{ marginTop: 4, fontSize: 13, lineHeight: 1.4, color: "var(--ink-1)" }}>
                  {rangeLabel(start, end, now, true)} · {leftLabel(Math.max(1, Math.ceil((end - now) / MINUTE)))}
                </p>
                {e !== winner ? (
                  <p style={{ marginTop: 4, fontSize: 13, color: "var(--ink-1)" }}>{t("“{name}” counts now: added first.", { name: excName(winner) })}</p>
                ) : null}
                <div className="row" style={{ gap: 8, marginTop: 12 }}>
                  <button type="button" className="btn primary" onClick={() => endNow(index)}>
                    {t("End now")}
                  </button>
                  <a className="btn" href={editHref(index)} style={{ borderColor: "var(--ink-1)" }}>
                    {t("Edit")}
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <section>
        <h2 className="h2" style={{ margin: "6px 0 10px" }}>
          {t("Coming up")}
        </h2>
        <div className="card list">
          {upcoming.map(({ e, index, start, end }) => (
            <a key={index} className="exc" href={editHref(index)}>
              <Swatch color={strong(e.temperature)} />
              <span className="grow">
                <span className="row between">
                  <span className="d" style={{ fontSize: 16, overflowWrap: "anywhere" }}>
                    {excName(e)}
                  </span>
                  <span className="m" style={{ flexShrink: 0, fontSize: 12, color: "var(--ink-1)" }}>
                    {programLabel(model, e.temperature)}
                  </span>
                </span>
                <span className="note" style={{ display: "block", marginTop: 3 }}>
                  {rangeLabel(start, end, now)}
                </span>
              </span>
              <Icon name="next" size={16} color="var(--ink-3)" />
            </a>
          ))}
          {upcoming.length ? null : (
            <p className="note" style={{ padding: "14px 0" }}>
              {t("Nothing coming up.")}
            </p>
          )}
        </div>
      </section>
      {past.length ? <Past items={past} onRemove={() => actions.saveExceptions(exceptions.filter((e) => excEnd(e) > now))} /> : null}
    </div>
  );
}

function Month({ selected, onSelect }) {
  const { model, now } = useStore();
  const today = startOfDay(now);
  const [first, setFirst] = useState(() => {
    const d = new Date(now);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  });
  const year = new Date(first).getUTCFullYear();
  const month = new Date(first).getUTCMonth();
  const marked = exceptionDays(model.exceptions, year, month);
  const move = (by) => setFirst(Date.UTC(year, month + by, 1));

  return (
    <section className="card" style={{ padding: "8px 10px 12px" }}>
      <div className="row between">
        <button type="button" className="round" aria-label={t("Previous month")} onClick={() => move(-1)}>
          ‹
        </button>
        <h2 className="d" aria-live="polite" style={{ fontSize: 17 }}>
          {cap(t(MONTHS[month]))} {year}
        </h2>
        <button type="button" className="round" aria-label={t("Next month")} onClick={() => move(1)}>
          ›
        </button>
      </div>
      <div className="month">
        {[0, 1, 2, 3, 4, 5, 6].map((d) => (
          <span key={d} aria-hidden="true">
            {dayShort(d)}
          </span>
        ))}
        {Array.from({ length: daysInMonth(year, month) }, (_, i) => {
          const ms = first + i * DAY_MS;
          // The colour of the day's first exception.
          const e = marked.has(i + 1) ? model.exceptions.find((x) => excStart(x) < ms + DAY_MS && excEnd(x) > ms) : null;
          const isToday = ms === today;
          const dot = isToday ? "var(--ember)" : e ? strong(e.temperature) : "transparent";
          return (
            <button
              key={i}
              type="button"
              className={isToday ? "today" : undefined}
              aria-pressed={ms === selected}
              aria-current={isToday ? "date" : undefined}
              aria-label={[longDayLabel(ms, now), e ? t("has an exception") : null].filter(Boolean).join(", ")}
              onClick={() => onSelect(ms)}
              style={{ gridColumnStart: i === 0 ? weekday(ms) + 1 : undefined, background: e ? soft(e.temperature) : undefined }}
            >
              {i + 1}
              <span className="dot" aria-hidden="true" style={{ background: dot }} />
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Day({ day }) {
  const { model, now } = useStore();
  const rows = dayRows(model, day);
  const minute = (ms) => (ms - day) / MINUTE;
  const title = cap(longDayLabel(day, now));
  // An exception that runs through midnight didn't begin with the week block.
  const note = scheduledAt(model, day).exception ? "" : carriedNote(model, day);
  return (
    <section className="card">
      <h2 className="d" style={{ fontSize: 17 }}>
        {day === startOfDay(now) ? `${title} · ${t("today")}` : title}
      </h2>
      <div className="daybar" aria-hidden="true">
        {rows.map((r) => (
          <i
            key={r.start}
            style={{
              left: `${minute(r.start) / 14.4}%`,
              width: `calc(${(minute(r.end) - minute(r.start)) / 14.4}% - 2px)`,
              background: soft(r.key),
              boxShadow: r.exception ? "inset 0 0 0 1.5px var(--ink-0)" : undefined,
            }}
          />
        ))}
      </div>
      <div className="hours" aria-hidden="true" style={{ marginBottom: 8 }}>
        {["00", "06", "12", "18", "24"].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
      {rows.map((r) => (
        <div key={r.start} className="row" style={{ minHeight: 28, gap: 10, fontSize: 14 }}>
          <span className="m" style={{ width: 88, flexShrink: 0, fontSize: 12, letterSpacing: 0, color: "var(--ink-2)" }}>
            {minutesToHhmm(minute(r.start))}–{minutesToHhmm(minute(r.end))}
          </span>
          <Swatch color={strong(r.key)} />
          <span style={{ fontWeight: r.exception ? 600 : 400 }}>
            {programLabel(model, r.key)}
            {r.exception?.description ? ` · ${r.exception.description}` : ""}
            {r.carried && note ? <span style={{ color: "var(--ink-2)" }}> · {note}</span> : null}
          </span>
        </div>
      ))}
    </section>
  );
}

function Past({ items, onRemove }) {
  const { model, now } = useStore();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false);
  const n = items.length;
  return (
    <section className="card list" style={{ paddingTop: 0, paddingBottom: 0 }}>
      <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t("Past · {n}", { n })}
        <span className="m" style={{ fontSize: 12, fontWeight: 400, color: "var(--ink-2)" }}>
          {open ? t("Hide") : t("Show")}
        </span>
      </button>
      {open ? (
        <>
          {(all ? items : items.slice(0, PAST_LIMIT)).map(({ e, index, start }) => (
            <a
              key={index}
              className="row between"
              href={editHref(index)}
              style={{ minHeight: 48, borderTop: "1px solid var(--line)", fontSize: 14, textDecoration: "none" }}
            >
              <span style={{ overflowWrap: "anywhere" }}>
                {excName(e)} · {dateLabel(start, now)}
              </span>
              <span className="m" style={{ flexShrink: 0, fontSize: 12, color: "var(--ink-2)" }}>
                {programLabel(model, e.temperature)}
              </span>
            </a>
          ))}
          <div className="row" style={{ gap: 8, flexWrap: "wrap", padding: "12px 0", borderTop: "1px solid var(--line)" }}>
            {!all && n > PAST_LIMIT ? (
              <button type="button" className="btn" onClick={() => setAll(true)}>
                {t("Show all {n}", { n })}
              </button>
            ) : null}
            <button type="button" className="btn danger" onClick={() => setAsking(true)}>
              {t("Remove past exceptions")}
            </button>
          </div>
        </>
      ) : null}
      {asking ? (
        <Confirm
          title={t("Remove past exceptions")}
          body={n === 1 ? t("Remove 1 past exception? This can't be undone.") : t("Remove {n} past exceptions? This can't be undone.", { n })}
          action={t("Remove")}
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            onRemove();
          }}
        />
      ) : null}
    </section>
  );
}
