// History: room temperature against target for 24 hours, 7 or 30 days, a
// headline, and "Worth knowing". Read-only: the screen only fetches
// /history and /moments (24 hours). Each range is fetched once per visit
// (again after 2 minutes); the history query is heavy on the server.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { t, tc } from "../i18n.js";
import { useStore } from "../store.jsx";
import { Skeleton } from "../components/ui.jsx";
import HistoryChart from "../components/HistoryChart.jsx";
import {
  RANGES,
  averageHeadline,
  bucketNote,
  dayFacts,
  hasRoomData,
  periodRows,
  summarize,
  toSeries,
} from "../components/HistoryData.js";

const REFETCH_AFTER_S = 120;

const card = {
  margin: "12px 16px 0",
  padding: "14px 14px 12px",
  background: "var(--bFFFFFF, #FFFFFF)",
  borderRadius: 24,
};

const overlay = {
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  textAlign: "center",
  borderRadius: 16,
  padding: "0 20px",
};

function RangePicker({ value, onChange }) {
  return (
    <div
      role="group"
      aria-label={t("Period")}
      style={{
        marginTop: 12,
        display: "grid",
        gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
        padding: 4,
        background: "var(--bE4E6EC, #E4E6EC)",
        borderRadius: 14,
      }}
    >
      {RANGES.map((r) => {
        const on = r.value === value;
        return (
          <button
            key={r.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(r.value)}
            style={{
              height: 44,
              border: "none",
              borderRadius: 10,
              fontSize: 13,
              fontWeight: on ? 600 : 500,
              background: on ? "var(--bFFFFFF, #FFFFFF)" : "transparent",
              color: on ? "var(--t17181C, #17181C)" : "var(--t3A3F4B, #3A3F4B)",
            }}
          >
            {t(r.label)}
          </button>
        );
      })}
    </div>
  );
}

function Legend() {
  return (
    <div style={{ display: "flex", gap: 16, fontSize: 12, color: "var(--t3A3F4B, #3A3F4B)" }}>
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ width: 14, height: 3, borderRadius: 2, background: "var(--b17181C, #17181C)" }} />
        {t("room")}
      </span>
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span
          style={{
            width: 14,
            height: 10,
            borderRadius: 2,
            background: "var(--bFFE1CC, #FFE1CC)",
            borderTop: "2px solid #FF9A5C",
            boxSizing: "border-box",
          }}
        />
        {t("target")}
      </span>
    </div>
  );
}

// The chart box when there is no chart: loading, error, empty, saving off.
function ChartState({ kind, onRetry }) {
  if (kind === "loading") {
    return (
      <div style={{ position: "relative", marginTop: 10, height: 180 }} aria-busy="true">
        <Skeleton height={180} style={{ borderRadius: 16 }} />
        <div style={{ ...overlay, fontSize: 14, color: "var(--t3A3F4B, #3A3F4B)" }}>{t("Loading…")}</div>
      </div>
    );
  }
  if (kind === "error") {
    return (
      <div style={{ position: "relative", marginTop: 10, height: 180 }}>
        <div role="alert" style={{ ...overlay, gap: 8, background: "var(--bFDE7E7, #FDE7E7)" }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--t8A1C1C, #8A1C1C)" }}>{t("Couldn't load the temperatures")}</div>
          <button
            type="button"
            onClick={onRetry}
            style={{
              height: 44,
              padding: "0 16px",
              borderRadius: 12,
              border: "none",
              background: "var(--b17181C, #17181C)",
              color: "#FFFFFF",
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {t("Try again")}
          </button>
        </div>
      </div>
    );
  }
  const off = kind === "off";
  return (
    <div style={{ position: "relative", marginTop: 10, height: 180 }}>
      <div style={{ ...overlay, gap: 6, background: "var(--bF3F4F7, #F3F4F7)" }}>
        <div style={{ fontSize: 15, fontWeight: 600 }}>{t("No data yet")}</div>
        <div style={{ fontSize: 13, color: "var(--t3A3F4B, #3A3F4B)" }}>
          {off
            ? t("Saving thermostat messages is off. Turn it on and the chart shows everything saved, earlier data included.")
            : t("Nothing has been saved for this period yet. The chart fills in as the thermostat reports.")}
        </div>
        {off ? (
          <a
            href="#/settings"
            style={{ fontSize: 13, fontWeight: 600, textDecoration: "none", minHeight: 44, display: "inline-flex", alignItems: "center" }}
          >
            {t("Open Settings")}
          </a>
        ) : null}
      </div>
    </div>
  );
}

function WorthKnowing({ rows }) {
  if (!rows.length) return null;
  return (
    <section style={{ margin: "14px 16px 0" }} aria-labelledby="history-worth">
      <h2 id="history-worth" style={{ margin: 0, padding: "0 8px", fontSize: 13, fontWeight: 600, color: "var(--t5E6472, #5E6472)" }}>
        {t("Worth knowing")}
      </h2>
      <ul style={{ margin: "8px 0 0", padding: "4px 16px", listStyle: "none", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 24 }}>
        {rows.map((row, i) => (
          <li
            key={`${row.when}-${i}`}
            style={{
              minHeight: 46,
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "6px 0",
              boxSizing: "border-box",
              borderBottom: i < rows.length - 1 ? "1px solid var(--lECEEF3, #ECEEF3)" : "none",
            }}
          >
            {row.when ? <span style={{ width: 52, flexShrink: 0, fontSize: 13, fontWeight: 600 }}>{row.when}</span> : null}
            <span style={{ fontSize: 13, lineHeight: 1.4, color: "var(--t3A3F4B, #3A3F4B)" }}>{row.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function History() {
  const { model } = useStore();
  const timeZone = model.location?.timezone;
  const logOff = model.log_opentherm === false;

  const [range, setRange] = useState("24h");
  const [prevRange, setPrevRange] = useState(null);
  const [cache, setCache] = useState({}); // range -> series
  const [pending, setPending] = useState(null); // range being fetched
  const [failed, setFailed] = useState(null); // range whose fetch failed
  const [moments, setMoments] = useState(undefined); // undefined: loading; null: none
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const seq = useRef(0);

  const load = useCallback((r) => {
    const id = ++seq.current;
    setPending(r);
    setFailed(null);
    api.history(r).then(
      (data) => {
        setCache((c) => ({ ...c, [r]: toSeries(data, Date.now() / 1000) }));
        if (seq.current === id) setPending(null);
      },
      () => {
        if (seq.current === id) {
          setPending(null);
          setFailed(r);
        }
      }
    );
  }, []);

  useEffect(() => {
    if (logOff) return;
    const cached = cacheRef.current[range];
    if (!cached || Date.now() / 1000 - cached.fetchedAt > REFETCH_AFTER_S) load(range);
  }, [range, logOff, load]);

  useEffect(() => {
    if (logOff || range !== "24h" || moments !== undefined) return;
    api.moments().then(
      (m) => setMoments(m && m.available !== false ? m : null),
      () => setMoments(null)
    );
  }, [range, logOff, moments]);

  const choose = (r) => {
    if (r === range) return;
    setPrevRange(range);
    setRange(r);
  };

  // While a range loads for the first time, the previous one stays, dimmed.
  const current = cache[range];
  const shown = current || (pending === range && prevRange ? cache[prevRange] : null) || null;
  const switching = !current && !!shown;

  let state;
  if (logOff) state = "off";
  else if (shown && hasRoomData(shown)) state = "chart";
  else if (shown && !switching) state = "empty";
  else if (failed === range) state = "error";
  else state = "loading";

  const facts = useMemo(() => {
    if (state !== "chart") return null;
    const s = summarize(shown, timeZone);
    if (shown.range === "24h") {
      if (moments === undefined) return { headline: null, rows: [] };
      return dayFacts(s, moments, timeZone);
    }
    return { headline: averageHeadline(s), rows: periodRows(shown, s, timeZone) };
  }, [state, shown, moments, timeZone]);

  const note = bucketNote(shown ? shown.bucket : RANGES.find((r) => r.value === range).bucket);
  const chartLabel = facts?.headline
    ? `${t("Room temperature against target.")} ${facts.headline}`
    : t("Room temperature against target.");

  return (
    <>
      <header className="ts-header">
        <a className="ts-back" href="#/" style={{ minHeight: 44, margin: "-10px 0" }}>
          ← {tc("screen", "Home")}
        </a>
        <h1 className="ts-h1">{t("History")}</h1>
        <RangePicker value={range} onChange={choose} />
      </header>

      {facts ? (
        <section style={{ margin: "14px 16px 0", padding: "16px 18px", background: "var(--bFFE6D4, #FFE6D4)", borderRadius: 24 }}>
          {facts.headline ? (
            <p style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: 17, fontWeight: 600, lineHeight: 1.35 }}>
              {facts.headline}
            </p>
          ) : (
            <div aria-busy="true" aria-label={t("Loading")}>
              <Skeleton height={18} width="90%" />
              <Skeleton height={18} width="60%" style={{ marginTop: 6 }} />
            </div>
          )}
        </section>
      ) : null}

      <section style={card} aria-busy={pending ? "true" : undefined}>
        <Legend />
        {state === "chart" ? (
          <HistoryChart series={shown} timeZone={timeZone} label={chartLabel} dim={switching} />
        ) : (
          <>
            <ChartState kind={state} onRetry={() => load(range)} />
            <div style={{ marginTop: 6, height: 14 }} />
          </>
        )}
        <div style={{ marginTop: 8, fontSize: 11, color: "var(--t5E6472, #5E6472)" }}>{note}</div>
      </section>

      {facts ? <WorthKnowing rows={facts.rows} /> : null}
    </>
  );
}
