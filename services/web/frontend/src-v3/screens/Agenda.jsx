// Agenda (#/agenda): one-off changes to the week schedule. A month calendar
// with the tapped day laid out, then what runs now, what is coming up and the
// past ones. Design: Agenda.dc.html.
import React, { useEffect, useRef, useState } from "react";
import { t } from "../i18n.js";
import { useStore } from "../store.jsx";
import { activeException, excEnd, excStart, program, splitExceptions, startOfDay, toExcTime } from "../schedule.js";
import { AgendaCalendar, AgendaDay } from "../components/AgendaCalendar.jsx";
import {
  dateLabel,
  excName,
  isoDate,
  leftLabel,
  MINUTE,
  programLabel,
  rangeLabel,
  tempLabel,
} from "../components/AgendaUtil.js";

// Past exceptions shown before "Show all".
const PAST_LIMIT = 5;

const TEXT = "var(--t17181C, #17181C)";
const SOFT = "var(--t3A3F4B, #3A3F4B)";
const MUTED = "var(--t5E6472, #5E6472)";
const LINE = "1px solid var(--lECEEF3, #ECEEF3)";
const CARD = { background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 24 };
const H2 = { margin: "0 8px 8px", fontSize: 13, fontWeight: 600, color: MUTED };
const editHref = (index) => `#/agenda/edit?index=${index}`;

export default function Agenda() {
  const { model, now, actions } = useStore();
  const today = startOfDay(now);
  const [month, setMonth] = useState(() => ({ y: new Date(now).getUTCFullYear(), m: new Date(now).getUTCMonth() }));
  const [picked, setPicked] = useState(null); // the day tapped, fake-UTC ms
  const selected = picked ?? today;

  const exceptions = model.exceptions || [];
  const split = splitExceptions(exceptions, now);

  const moveMonth = (delta) =>
    setMonth(({ y, m }) => {
      const d = new Date(Date.UTC(y, m + delta, 1));
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
    });

  // "+ New" starts on the tapped day unless that day is over.
  const newHref = picked !== null && picked >= today ? `#/agenda/edit?date=${isoDate(picked)}` : "#/agenda/edit";

  // The end becomes now (to the minute); one that only just started is removed.
  const endNow = (index) => {
    const list = model.exceptions || [];
    const e = list[index];
    if (!e) return;
    const end = Math.floor(now / MINUTE) * MINUTE;
    const next =
      end > excStart(e)
        ? list.map((x, i) => (i === index ? { ...x, end: toExcTime(end, true) } : x))
        : list.filter((_, i) => i !== index);
    actions.saveExceptions(next).catch(() => {});
  };

  const removePast = () => {
    const list = model.exceptions || [];
    actions.saveExceptions(list.filter((e) => excEnd(e) > now)).catch(() => {});
  };

  return (
    <>
      <header className="ts-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <p className="ts-sub" style={{ margin: 0 }}>
            {t("One-off changes to the schedule")}
          </p>
          <h1 className="ts-h1" style={{ marginTop: 2 }}>
            {t("Agenda")}
          </h1>
        </div>
        <a
          href={newHref}
          style={{
            height: 44,
            padding: "0 16px",
            borderRadius: 22,
            background: "var(--b17181C, #17181C)",
            color: "#FFFFFF",
            display: "flex",
            alignItems: "center",
            flexShrink: 0,
            fontSize: 13,
            fontWeight: 600,
            textDecoration: "none",
          }}
        >
          {t("+ New")}
        </a>
      </header>

      <AgendaCalendar
        year={month.y}
        month={month.m}
        selected={selected}
        now={now}
        exceptions={exceptions}
        onMonth={moveMonth}
        onSelect={setPicked}
      />
      <AgendaDay model={model} dayMs={selected} now={now} />

      {exceptions.length ? (
        <>
          <NowSection model={model} items={split.now} now={now} onEnd={endNow} />
          <UpcomingSection model={model} items={split.upcoming} now={now} />
          <PastSection model={model} items={split.past} now={now} onRemove={removePast} />
        </>
      ) : (
        <EmptyState />
      )}
    </>
  );
}

// ── Now ──

function NowSection({ model, items, now, onEnd }) {
  const winner = activeException(model.exceptions, now);
  // The one in charge first (the first in list order wins on the server).
  const sorted = [...items].sort((a, b) => (b.e === winner) - (a.e === winner));
  return (
    <section style={{ padding: "16px 16px 0" }}>
      <h2 style={H2}>{t("Now")}</h2>
      {sorted.length ? (
        <div style={{ display: "grid", gap: 10 }}>
          {sorted.map((x) => (
            <NowCard
              key={x.index}
              model={model}
              item={x}
              now={now}
              overruledBy={winner && x.e !== winner ? excName(winner) : null}
              onEnd={() => onEnd(x.index)}
            />
          ))}
        </div>
      ) : (
        <div style={{ ...CARD, padding: 16, fontSize: 14, color: SOFT }}>
          {t("Nothing special right now. The schedule is in charge.")}
        </div>
      )}
    </section>
  );
}

function NowCard({ model, item, now, overruledBy, onEnd }) {
  const { e, index, start, end } = item;
  const p = program(e.temperature);
  const name = excName(e);
  const minutesLeft = Math.max(1, Math.ceil((end - now) / MINUTE));
  const done = Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
  const title = { fontFamily: "var(--font-display)", fontSize: 17, fontWeight: 600 };
  return (
    <article aria-label={name} style={{ padding: 16, borderRadius: 24, background: p.bg }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <span style={{ ...title, minWidth: 0, overflowWrap: "anywhere" }}>{name}</span>
        <span style={{ ...title, flexShrink: 0 }}>{tempLabel(model.predefined_temperatures?.[e.temperature])}</span>
      </div>
      <div style={{ marginTop: 2, fontSize: 13, color: SOFT }}>
        {t(p.name)} · {rangeLabel(start, end, now, true)} · {leftLabel(minutesLeft)}
      </div>
      {overruledBy ? (
        <div style={{ marginTop: 4, fontSize: 12, color: SOFT }}>
          {t("Overlaps with “{name}”, which was added first and counts now.", { name: overruledBy })}
        </div>
      ) : null}
      <div aria-hidden="true" style={{ marginTop: 12, height: 6, borderRadius: 3, background: "rgba(23,24,28,0.12)" }}>
        <div style={{ width: `${done.toFixed(1)}%`, height: 6, borderRadius: 3, background: "var(--b17181C, #17181C)" }} />
      </div>
      <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
        <button
          type="button"
          onClick={onEnd}
          style={{
            height: 44,
            padding: "0 16px",
            borderRadius: 14,
            border: "none",
            background: "var(--b17181C, #17181C)",
            color: "#FFFFFF",
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          {t("End now")}
        </button>
        <a
          href={editHref(index)}
          style={{
            height: 44,
            padding: "0 16px",
            borderRadius: 14,
            background: "var(--bFFFFFF, #FFFFFF)",
            color: TEXT,
            display: "flex",
            alignItems: "center",
            fontSize: 13,
            fontWeight: 600,
            textDecoration: "none",
          }}
        >
          {t("Edit")}
        </a>
      </div>
    </article>
  );
}

// ── Coming up ──

function UpcomingSection({ model, items, now }) {
  return (
    <section style={{ padding: "18px 16px 0" }}>
      <h2 style={H2}>{t("Coming up")}</h2>
      {items.length ? (
        <ul style={{ ...CARD, margin: 0, padding: "4px 0", listStyle: "none" }}>
          {items.map((x, i) => {
            const p = program(x.e.temperature);
            return (
              <li key={x.index} style={{ borderBottom: i < items.length - 1 ? LINE : undefined }}>
                <a
                  href={editHref(x.index)}
                  style={{
                    minHeight: 72,
                    padding: "10px 16px",
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    color: TEXT,
                    textDecoration: "none",
                  }}
                >
                  <span aria-hidden="true" style={{ width: 6, alignSelf: "stretch", flexShrink: 0, borderRadius: 3, background: p.color }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 15, fontWeight: 600, overflowWrap: "anywhere" }}>{excName(x.e)}</div>
                    <div style={{ marginTop: 2, fontSize: 12, color: SOFT }}>{rangeLabel(x.start, x.end, now)}</div>
                    <div style={{ marginTop: 1, fontSize: 12, color: SOFT }}>{programLabel(model, x.e.temperature)}</div>
                  </div>
                  <Chevron />
                </a>
              </li>
            );
          })}
        </ul>
      ) : (
        <div style={{ ...CARD, padding: 16, fontSize: 14, color: SOFT }}>{t("Nothing coming up.")}</div>
      )}
    </section>
  );
}

function Chevron() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      style={{ stroke: "var(--ss5E6472, #5E6472)", flexShrink: 0 }}
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

// ── Past ──

function PastSection({ model, items, now, onRemove }) {
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false);
  const keepRef = useRef(null);

  useEffect(() => {
    if (asking && keepRef.current) keepRef.current.focus();
  }, [asking]);

  if (!items.length) return null;
  const n = items.length;
  const shown = all ? items : items.slice(0, PAST_LIMIT);
  const more = shown.length < n;

  return (
    <section style={{ padding: "12px 16px 0" }}>
      <h2 style={{ margin: 0, fontSize: "inherit" }}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          style={{
            width: "100%",
            height: 48,
            padding: "0 8px",
            border: "none",
            background: "transparent",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 13,
            fontWeight: 600,
            color: MUTED,
          }}
        >
          <span>{t("Past · {n}", { n })}</span>
          <span>{open ? t("Hide") : t("Show")}</span>
        </button>
      </h2>
      {open ? (
        <>
          <ul style={{ ...CARD, margin: 0, padding: "4px 0", listStyle: "none", fontSize: 13 }}>
            {shown.map((x, i) => (
              <li key={x.index} style={{ borderBottom: i < shown.length - 1 || more ? LINE : undefined }}>
                <a
                  href={editHref(x.index)}
                  style={{
                    minHeight: 48,
                    padding: "0 16px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    color: TEXT,
                    textDecoration: "none",
                  }}
                >
                  <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                    {excName(x.e)} · {dateLabel(x.start, now)}
                  </span>
                  <span style={{ color: MUTED, flexShrink: 0 }}>{programLabel(model, x.e.temperature)}</span>
                </a>
              </li>
            ))}
            {more ? (
              <li>
                <button
                  type="button"
                  onClick={() => setAll(true)}
                  style={{
                    width: "100%",
                    minHeight: 48,
                    padding: "0 16px",
                    border: "none",
                    background: "transparent",
                    textAlign: "left",
                    fontSize: 13,
                    fontWeight: 600,
                    color: MUTED,
                  }}
                >
                  {t("Show all {n}", { n })}
                </button>
              </li>
            ) : null}
          </ul>
          {asking ? (
            <div
              role="alert"
              style={{
                marginTop: 8,
                padding: 12,
                borderRadius: 14,
                background: "var(--bFDE7E7, #FDE7E7)",
                color: "var(--t8A1C1C, #8A1C1C)",
                fontSize: 13,
              }}
            >
              {n === 1
                ? t("Remove 1 past exception? This can't be undone.")
                : t("Remove {n} past exceptions? This can't be undone.", { n })}
              <div style={{ marginTop: 8, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
                <button
                  ref={keepRef}
                  type="button"
                  onClick={() => setAsking(false)}
                  style={{
                    height: 44,
                    borderRadius: 12,
                    border: "1px solid var(--lD6D9E0, #D6D9E0)",
                    background: "var(--bFFFFFF, #FFFFFF)",
                    color: TEXT,
                    fontSize: 13,
                    fontWeight: 500,
                  }}
                >
                  {t("Keep them")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAsking(false);
                    onRemove();
                  }}
                  style={{
                    height: 44,
                    borderRadius: 12,
                    border: "none",
                    background: "#B42318",
                    color: "#FFFFFF",
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  {t("Remove")}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAsking(true)}
              style={{
                marginTop: 8,
                width: "100%",
                height: 44,
                borderRadius: 14,
                border: "1px solid var(--lD6D9E0, #D6D9E0)",
                background: "transparent",
                color: "var(--tB42318, #B42318)",
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              {t("Remove past exceptions")}
            </button>
          )}
        </>
      ) : null}
    </section>
  );
}

// ── empty ──

function EmptyState() {
  return (
    <section style={{ ...CARD, margin: "16px 16px 0", padding: "24px 20px", textAlign: "center" }}>
      <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 600 }}>{t("Nothing planned")}</h2>
      <p style={{ margin: "8px 0 0", fontSize: 14, lineHeight: 1.5, color: SOFT }}>
        {t("Add a one-off change for a holiday, a day working from home or guests. Afterwards the schedule simply carries on.")}
      </p>
      <a
        href="#/agenda/edit"
        style={{
          margin: "16px auto 0",
          width: 180,
          height: 48,
          borderRadius: 14,
          background: "var(--b17181C, #17181C)",
          color: "#FFFFFF",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 14,
          fontWeight: 600,
          textDecoration: "none",
        }}
      >
        {t("Add an exception")}
      </a>
    </section>
  );
}
