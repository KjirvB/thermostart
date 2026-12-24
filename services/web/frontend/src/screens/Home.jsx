// Home: the dial, the mode, what the boiler does, the graph and today.
import React, { useState } from "react";
import { Chart, Legend, RangePicker, useHistory } from "../components/Chart.jsx";
import { countdown, Garden, Snow } from "../components/Christmas.jsx";
import Dial from "../components/Dial.jsx";
import { Head, Icon, Segmented, soft, Stepper, strong, Swatch, useDelayed } from "../components/ui.jsx";
import { excName, longDayLabel } from "../lib/agenda.js";
import { boilerFlags, burning, hasFault } from "../lib/boiler.js";
import { programLabel, programName } from "../lib/blocks.js";
import { cap, dayAbbr, deg, hhmm, minutesToHhmm } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { DAY_MS, dayRows, localFromEpoch, minuteOfDay, nextChange, scheduledAt, SOURCE, startOfDay, weekday } from "../lib/schedule.js";
import { useStore } from "../store.jsx";

// "20:30", or "Sat 08:00" when it is a day or more away.
const soon = (ms, now) => (ms - now < DAY_MS ? hhmm(ms) : `${dayAbbr(weekday(ms))} ${hhmm(ms)}`);

// What the thermostat follows: { mode, color, name, until }.
function following(model, now) {
  const { key, exception } = scheduledAt(model, now);
  const next = nextChange(model, now);
  if (model.source === SOURCE.PAUSE) {
    return { mode: "pause", color: "var(--ink-3)", name: t("Paused"), until: t("until you resume") };
  }
  if (model.source === SOURCE.SERVER || model.source === SOURCE.MANUAL) {
    // v3 can hold a temperature past the next switch.
    const hold = model.live?.hold;
    let until = next ? t("until {time}", { time: soon(next.at, now) }) : "";
    if (hold?.kind === "forever") until = t("until you change it");
    if (hold?.kind === "hours") until = t("until {time}", { time: soon(localFromEpoch(hold.until, model.location?.timezone), now) });
    const name = model.source === SOURCE.MANUAL ? t("Set on the wall unit") : t("Set by hand");
    return { mode: "manual", color: "var(--ink-0)", name, until };
  }
  return {
    mode: "schedule",
    color: strong(key),
    name: exception ? excName(exception) : programName(key),
    until: next ? t("until {time}, then {program}", { time: soon(next.at, now), program: programLabel(model, next.key) }) : t("all week"),
  };
}

function boilerNow(model, target) {
  if (hasFault(model)) return { text: t("The boiler reports a fault"), color: "var(--bad)", link: true };
  if (model.live?.boiler_mode === "lost") return { text: t("Lost contact with the boiler"), color: "var(--bad)", link: true };
  const on = burning(model);
  if (on === null) return null;
  if (on) {
    const gap = target - model.room_temperature;
    return { text: gap > 0 ? t("Boiler on, {gap} to go", { gap: deg(gap) }) : t("Boiler on"), color: "var(--ember-text)" };
  }
  const flags = boilerFlags(model.ot0);
  if (model.live.boiler_mode === "opentherm" && flags.flame && flags.hotWater) return { text: t("Heating hot water"), color: "var(--ember-text)" };
  return { text: t("Boiler resting"), color: "var(--ink-3)" };
}

function Facts({ target }) {
  const { model, now } = useStore();
  const { live, outside_source: source, outside_temperature: outside } = model;
  const boiler = boilerNow(model, target);
  const content = boiler ? (
    <>
      <Icon name="boiler" size={16} color={boiler.color} />
      {boiler.text}
    </>
  ) : null;
  return (
    <div className="facts">
      {live?.online === false ? (
        <span style={{ color: "var(--bad)" }}>
          {live.last_seen
            ? t("No contact since {time}", { time: soonPast(localFromEpoch(live.last_seen, model.location?.timezone), now) })
            : t("No contact")}
        </span>
      ) : boiler?.link ? (
        <a href="#/boiler" style={{ color: boiler.color }}>
          {content}
        </a>
      ) : boiler ? (
        <span>{content}</span>
      ) : null}
      {source && outside !== null && outside !== undefined ? (
        <span>{t("{temp} outside", { temp: `${Math.round(outside / 10)}°` })}</span>
      ) : null}
    </div>
  );
}

const soonPast = (ms, now) => (now - ms < DAY_MS ? hhmm(ms) : `${dayAbbr(weekday(ms))} ${hhmm(ms)}`);

function Today() {
  const { model, now } = useStore();
  const day0 = startOfDay(now);
  const rows = dayRows(model, now);
  const minute = (ms) => (ms - day0) / 60000;
  return (
    <div className="card">
      <div className="dayline" aria-hidden="true">
        {rows.map((r) => (
          <i key={r.start} style={{ flex: `${minute(r.end) - minute(r.start)} 1 0%`, background: soft(r.key) }} />
        ))}
        <span className="nowmark" style={{ left: `${minuteOfDay(now) / 14.4}%` }} />
      </div>
      <div className="hours" aria-hidden="true" style={{ margin: "8px 0 10px" }}>
        {["00", "06", "12", "18", "24"].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        {rows.map((r) => {
          const current = r.start <= now && now < r.end;
          return (
            <div key={r.start} className="todayrow" aria-current={current ? "time" : undefined} style={current ? { background: soft(r.key) } : undefined}>
              <Swatch color={strong(r.key)} />
              <span className="d grow" style={{ fontSize: 15 }}>
                {r.exception ? excName(r.exception) : programName(r.key)}
              </span>
              <span className="m" style={{ fontSize: 11, color: "var(--ink-1)" }}>
                {minutesToHhmm(minute(r.start))}–{minutesToHhmm(minute(r.end))}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function Home({ theme }) {
  const { model, actions, now } = useStore();
  const [range, setRange] = useState("24h");
  const history = useHistory(range);
  const christmas = theme === "christmas";

  const saved = following(model, now);
  const target = useDelayed(model.target_temperature ?? 180, actions.setTarget);
  // A change still being made counts as by hand already.
  const state = target.editing ? { ...saved, mode: "manual", color: "var(--ink-0)", name: t("Set by hand"), until: "" } : saved;
  const paused = state.mode === "pause";
  const shown = paused ? model.pause_setpoint : target.value;

  const setMode = (mode) => {
    target.cancel();
    if (mode === state.mode) return;
    if (mode === "schedule") actions.resume();
    if (mode === "manual") actions.setTarget(model.target_temperature);
    if (mode === "pause") actions.pause();
  };

  return (
    <>
      {christmas ? <Snow /> : null}
      <Head
        eyebrow={[cap(longDayLabel(now, now)), christmas && countdown(now)].filter(Boolean).join(" · ")}
        title={
          <>
            {t("The house is")} <span style={{ color: "var(--ink-2)" }}>{deg(model.room_temperature)}</span>
          </>
        }
      />
      <div className="home" style={{ position: "relative", marginTop: 20 }}>
        <section aria-label={t("Target")}>
          <div className="pillrow">
            <span className="tag">
              <span className="dot" aria-hidden="true" style={{ background: state.color }} />
              {state.name}
            </span>
            {state.until}
          </div>
          <Dial
            target={shown}
            room={model.room_temperature}
            paused={paused}
            christmas={christmas}
            onTurn={(v) => target.change(v, false)}
            onDrop={target.flush}
            onCancel={target.cancel}
            onNudge={(v) => target.change(v)}
          />
          <div className="controls">
            <Segmented
              label={t("Mode")}
              className="pill"
              value={state.mode}
              onChange={setMode}
              options={[
                { value: "schedule", label: t("Schedule") },
                { value: "manual", label: t("Manual") },
                { value: "pause", label: t("Pause") },
              ]}
            />
            <Facts target={shown} />
            {state.mode === "manual" ? (
              <p style={{ fontSize: 14, color: "var(--ink-2)" }}>
                {t("You're driving.")}{" "}
                <button type="button" className="link" onClick={() => setMode("schedule")}>
                  {t("Back to the schedule")}
                </button>
              </p>
            ) : null}
            {paused ? (
              <div className="card row between" style={{ width: "100%", padding: "8px 8px 8px 16px", fontSize: 14, fontWeight: 500 }}>
                {t("Pause temperature")}
                <Stepper
                  value={model.pause_setpoint}
                  min={50}
                  max={200}
                  format={deg}
                  onSave={actions.savePauseTemp}
                  downLabel={t("Pause temperature half a degree cooler")}
                  upLabel={t("Pause temperature half a degree warmer")}
                />
              </div>
            ) : null}
          </div>
          {christmas ? <Garden target={shown} /> : null}
        </section>

        <div className="stack" style={{ gap: 22, marginTop: 14 }}>
          <section className="sec">
            <header>
              <h2 className="d">{t("History")}</h2>
              <RangePicker value={range} onChange={setRange} className="m" />
            </header>
            <div className="card">
              <Chart history={history} height={150} />
              {history.state === "chart" ? (
                <>
                  <Legend />
                  <a className="insight" href="#/history">
                    <Icon name="trend" size={18} color="var(--ember-text)" />
                    <span className="grow">{history.lead}</span>
                    <Icon name="next" size={16} color="var(--ink-3)" />
                  </a>
                </>
              ) : null}
            </div>
          </section>
          <section className="sec">
            <header>
              <h2 className="d">{t("Today")}</h2>
              <a className="sublink" href="#/schedule">
                {t("Edit schedule")}
                <Icon name="next" size={14} />
              </a>
            </header>
            <Today />
          </section>
        </div>
      </div>
    </>
  );
}
