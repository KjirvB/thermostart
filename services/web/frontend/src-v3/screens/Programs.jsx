// Temperatures (#/programs): the five programs with their temperature
// (5–30°, half degrees) and, when the boiler allows it, hot water per program;
// the pause temperature (5–20°) and hot water while paused.
//
// −/+ show the new value at once and save 0.6 s after the last tap, so a run
// of taps sends one change.
import React, { useEffect, useRef, useState } from "react";
import { t } from "../../src/lib/i18n.js";
import { useStore } from "../store.jsx";
import { hasHotWaterControl, PROGRAMS } from "../../src/lib/schedule.js";
import { programName } from "../components/ScheduleParts.jsx";
import { InfoButton } from "../components/ui.jsx";

const DELAY = 600;
const PROGRAM_RANGE = [50, 300]; // tenths
const PAUSE_RANGE = [50, 200];
const PAUSE_KEY = "__pause";

// Half a degree up or down in tenths; a value off the half-degree grid snaps to it.
function halfStep(tenths, dir, [min, max]) {
  const next = dir > 0 ? Math.floor(tenths / 5) * 5 + 5 : Math.ceil(tenths / 5) * 5 - 5;
  return Math.min(max, Math.max(min, next));
}

const fixed = (tenths) => (tenths === null || tenths === undefined ? "—" : `${(tenths / 10).toFixed(1)}°`);

// A translated sentence with {word} placeholders shown in bold.
function withBold(text, words) {
  return text.split(/\{(\w+)\}/).map((part, i) =>
    i % 2 ? (
      <b key={i} style={{ color: "var(--t17181C, #17181C)" }}>
        {words[part] ?? part}
      </b>
    ) : (
      part
    )
  );
}

// Values waiting to be saved, keyed by program (or PAUSE_KEY). Each key saves
// DELAY ms after its last change, and on leaving the screen.
function useDebouncedSaves(send) {
  const [pending, setPending] = useState({});
  const pendingRef = useRef({});
  const timers = useRef({});
  const sendRef = useRef(send);
  sendRef.current = send;

  const flush = (key) => {
    clearTimeout(timers.current[key]);
    delete timers.current[key];
    if (!(key in pendingRef.current)) return;
    const value = pendingRef.current[key];
    const { [key]: _, ...rest } = pendingRef.current;
    pendingRef.current = rest;
    setPending(rest);
    sendRef.current(key, value);
  };

  const change = (key, value) => {
    pendingRef.current = { ...pendingRef.current, [key]: value };
    setPending(pendingRef.current);
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(() => flush(key), DELAY);
  };

  useEffect(
    () => () => {
      for (const key of Object.keys(pendingRef.current)) flush(key);
    },
    [] // eslint-disable-line react-hooks/exhaustive-deps
  );

  return [pending, change];
}

export default function Programs() {
  const { model, actions } = useStore();
  const modelRef = useRef(model);
  modelRef.current = model;
  const temps = model.predefined_temperatures || {};
  const dhw = model.dhw_programs || {};
  const hotWater = hasHotWaterControl(model);

  const [pending, change] = useDebouncedSaves((key, value) => {
    const m = modelRef.current;
    if (key === PAUSE_KEY) {
      if (value !== m.pause_setpoint) actions.savePause({ setpoint: value / 10 }).catch(() => {});
    } else if (value !== (m.predefined_temperatures || {})[key]) {
      actions.savePrograms({ [key]: value }).catch(() => {});
    }
  });

  const toggleWater = (key) => {
    const next = {};
    for (const p of PROGRAMS) next[p.key] = dhw[p.key] ? 1 : 0;
    next[key] = next[key] ? 0 : 1;
    actions.saveDhw(next).catch(() => {});
  };

  const pauseTemp = pending[PAUSE_KEY] ?? model.pause_setpoint ?? 160;
  const ready = t("Ready");
  const saving = t("Saving");

  return (
    <>
      <header className="ts-header">
        <a className="ts-back" href="#/schedule">
          ← {t("Schedule")}
        </a>
        <h1 className="ts-h1">{t("Temperatures")}</h1>
        <p className="ts-sub" style={{ fontSize: 14 }}>
          {t("A change applies everywhere the program is used.")}
        </p>
      </header>

      <section style={{ margin: "14px 16px 0", padding: "4px 12px", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 24 }}>
        {PROGRAMS.map((p, i) => {
          const name = programName(p.key);
          const value = pending[p.key] ?? temps[p.key];
          const on = !!dhw[p.key];
          return (
            <div
              key={p.key}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                minHeight: 64,
                borderBottom: i < PROGRAMS.length - 1 ? "1px solid var(--lECEEF3, #ECEEF3)" : "none",
              }}
            >
              <span aria-hidden="true" style={{ width: 12, height: 32, borderRadius: 6, flexShrink: 0, background: p.color }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{name}</div>
                <div style={{ fontSize: 11, color: "var(--t5E6472, #5E6472)" }}>{t(p.note)}</div>
              </div>
              {hotWater ? (
                <button
                  type="button"
                  onClick={() => toggleWater(p.key)}
                  aria-label={t("Hot water for {name}: {state}", { name, state: on ? ready : saving })}
                  style={{
                    height: 44,
                    padding: "0 10px",
                    borderRadius: 14,
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                    flexShrink: 0,
                    fontSize: 12,
                    fontWeight: 600,
                    ...(on
                      ? { border: "none", background: "var(--b17181C, #17181C)", color: "#FFFFFF" }
                      : { border: "1px solid var(--lD6D9E0, #D6D9E0)", background: "var(--bFFFFFF, #FFFFFF)", color: "var(--t3A3F4B, #3A3F4B)" }),
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />
                  </svg>
                  {on ? ready : saving}
                </button>
              ) : null}
              <div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
                <PlainStep
                  label={t("{name} cooler", { name })}
                  disabled={value === undefined || value <= PROGRAM_RANGE[0]}
                  onClick={() => change(p.key, halfStep(value, -1, PROGRAM_RANGE))}
                >
                  −
                </PlainStep>
                <span
                  aria-live="polite"
                  style={{ width: 46, textAlign: "center", fontFamily: "var(--font-display)", fontSize: 16, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}
                >
                  {fixed(value)}
                </span>
                <PlainStep
                  label={t("{name} warmer", { name })}
                  disabled={value === undefined || value >= PROGRAM_RANGE[1]}
                  onClick={() => change(p.key, halfStep(value, 1, PROGRAM_RANGE))}
                >
                  +
                </PlainStep>
              </div>
            </div>
          );
        })}
      </section>
      <div style={{ margin: "2px 16px 0 28px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 12, color: "var(--t5E6472, #5E6472)" }}>
        <span>{hotWater ? t("Hot water per program") : t("Hot water needs OpenTherm")}</span>
        <InfoButton title={t("Hot water")}>
          {hotWater ? (
            <>
              <p>{withBold(t("{ready} keeps hot water available: faster at the tap, more gas. {saving} heats it only when needed."), { ready, saving })}</p>
              <p>{withBold(t("With a combi boiler, {saving} means a short wait at the tap; with a tank, the tank may cool down."), { saving })}</p>
            </>
          ) : (
            <p>{t("Hot water choices need the thermostat to talk OpenTherm with the boiler, on firmware from 2014-08-25 or newer.")}</p>
          )}
        </InfoButton>
      </div>

      <section style={{ margin: "4px 16px 0", padding: "14px 16px", background: "var(--bE6E8EE, #E6E8EE)", borderRadius: 24 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{t("When paused")}</h2>
        <div style={{ fontSize: 12, color: "var(--t3A3F4B, #3A3F4B)", marginTop: 2 }}>
          {t("5–20°")}
        </div>
        <div style={{ marginTop: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 14 }}>
            <PlainStep
              label={t("Pause temperature cooler")}
              disabled={pauseTemp <= PAUSE_RANGE[0]}
              onClick={() => change(PAUSE_KEY, halfStep(pauseTemp, -1, PAUSE_RANGE))}
            >
              −
            </PlainStep>
            <span
              aria-live="polite"
              style={{ width: 54, textAlign: "center", fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}
            >
              {fixed(pauseTemp)}
            </span>
            <PlainStep
              label={t("Pause temperature warmer")}
              disabled={pauseTemp >= PAUSE_RANGE[1]}
              onClick={() => change(PAUSE_KEY, halfStep(pauseTemp, 1, PAUSE_RANGE))}
            >
              +
            </PlainStep>
          </div>
          {hotWater ? (
            <button
              type="button"
              onClick={() => actions.savePause({ dhw: !model.pause_dhw }).catch(() => {})}
              style={{
                height: 44,
                padding: "0 16px",
                borderRadius: 14,
                border: "none",
                fontSize: 13,
                fontWeight: 600,
                ...(model.pause_dhw
                  ? { background: "var(--b17181C, #17181C)", color: "#FFFFFF" }
                  : { background: "var(--bFFFFFF, #FFFFFF)", color: "var(--t17181C, #17181C)" }),
              }}
            >
              {t("Hot water: {state}", { state: model.pause_dhw ? ready : saving })}
            </button>
          ) : null}
        </div>
      </section>
    </>
  );
}

// A borderless − or + of 44 px.
function PlainStep({ label, disabled, onClick, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      style={{ width: 44, height: 44, border: "none", background: "transparent", fontSize: 20, color: "var(--t17181C, #17181C)" }}
    >
      {children}
    </button>
  );
}
