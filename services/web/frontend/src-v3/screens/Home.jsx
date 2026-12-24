// Home (design: Main.dc.html, "Home in every mode"): the house with the room
// temperature, what the thermostat follows, the target, and today's schedule.
// In the Christmas theme the house becomes a snowy scene.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { t, tc } from "../../src/lib/i18n.js";
import { useStore } from "../store.jsx";
import { burning } from "../../src/lib/boiler.js";
import {
  DAY_MS,
  SOURCE,
  activeException,
  carriedFrom,
  dayBlocks,
  dayRows,
  excEnd,
  hasHotWaterControl,
  localFromEpoch,
  minuteOfDay,
  nextChange,
  program,
  scheduledAt,
  startOfDay,
  weekday,
} from "../../src/lib/schedule.js";
import { cap, dayName, duration, hhmm, minutesToHhmm, shortDate } from "../../src/lib/format.js";
import House from "../components/House.jsx";
import ChristmasScene, { Garland, Snowfall, meltAt } from "../components/ChristmasScene.jsx";

const MIN_TARGET = 5;
const MAX_TARGET = 30;
const MIN_PAUSE = 5;
const MAX_PAUSE = 20;
const STEP = 0.5;
const SEND_DELAY = 700; // ms after the last − / + tap

const WHITE = "var(--bFFFFFF, #FFFFFF)";
const DARK = "var(--b17181C, #17181C)";
const INK = "var(--t17181C, #17181C)";
const MUTED = "var(--t5E6472, #5E6472)";
const SOFT = "var(--t3A3F4B, #3A3F4B)";
const LINE = "var(--lD6D9E0, #D6D9E0)";
const AGENDA_BG = "var(--bFFF7D6, #FFF7D6)";
const PAUSED_BG = "var(--bE6E8EE, #E6E8EE)";
const OFFLINE_BG = "var(--bFDE7E7, #FDE7E7)";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const snap = (v) => Math.round(v / STEP) * STEP;
const tenthsToC = (tenths) => (tenths === null || tenths === undefined ? null : tenths / 10);

// ── copy helpers ──

// Program temperatures: 160 -> "16°", 185 -> "18.5°".
function programDeg(tenths) {
  if (tenths === null || tenths === undefined) return "—";
  return `${Number((tenths / 10).toFixed(1))}°`;
}

// "Base 16°"
function programLabel(model, key) {
  return `${t(program(key).name)} ${programDeg(model.predefined_temperatures?.[key])}`;
}

// The light colour of a program without its theme variable, for the agenda
// stripe (the design writes the stripe colours as bare hex).
function bareBg(key) {
  const m = /#[0-9A-Fa-f]{6}/.exec(program(key).bg);
  return m ? m[0] : "#ECEEF3";
}

// A coming moment: "20:30", "06:45 tomorrow", "midnight" or "Fri 12 Dec, 06:45"
// (a later midnight as the end of the day before: "Fri 11 Dec, 24:00").
function atLabel(ms, nowMs) {
  const day = Math.floor(ms / DAY_MS);
  const today = Math.floor(nowMs / DAY_MS);
  const midnight = ms % DAY_MS === 0;
  const time = hhmm(ms);
  if (day === today) return time;
  if (day === today + 1) return midnight ? t("midnight") : t("{time} tomorrow", { time });
  if (midnight) return t("{date}, {time}", { date: shortDate(ms - DAY_MS), time: "24:00" });
  return t("{date}, {time}", { date: shortDate(ms), time });
}

// A past moment: "16:31", "16:31 yesterday" or "Mon 7 Dec, 16:31".
function sinceLabel(ms, nowMs) {
  const day = Math.floor(ms / DAY_MS);
  const today = Math.floor(nowMs / DAY_MS);
  const time = hhmm(ms);
  if (day === today) return time;
  if (day === today - 1) return t("{time} yesterday", { time });
  return t("{date}, {time}", { date: shortDate(ms), time });
}

function exceptionName(e) {
  return e.description || t(program(e.temperature).name);
}

// "15 nights to Christmas" in December (the thermostat's clock), else null.
function christmasCount(nowMs) {
  const d = new Date(nowMs);
  if (d.getUTCMonth() !== 11) return null;
  const nights = 25 - d.getUTCDate();
  if (nights > 1) return t("{n} nights to Christmas", { n: nights });
  if (nights === 1) return t("1 night to Christmas");
  if (nights === 0) return t("Merry Christmas");
  return null;
}

// ── state helpers ──

// What the thermostat follows. kind: schedule | exception | app |
// appException | wall | paused. offline: no contact (last known values).
function homeMode(model, now) {
  const exception = activeException(model.exceptions, now);
  let kind = "schedule";
  if (model.source === SOURCE.PAUSE) kind = "paused";
  else if (model.source === SOURCE.SERVER) kind = exception ? "appException" : "app";
  else if (model.source === SOURCE.MANUAL) kind = "wall";
  else if (model.source === SOURCE.EXCEPTION || exception) kind = "exception";
  return { kind, exception, offline: model.live?.online === false };
}

// What the boiler does: "heating" or "warm" when known (the OpenTherm flame,
// or the on/off output hv); otherwise "below" or "reached" from the
// temperatures (still detecting, OpenTherm lost).
function heatState(model, room, target) {
  const b = burning(model);
  if (b === true) return "heating";
  if (b === false) return "warm";
  return room !== null && room < target - 0.1 ? "below" : "reached";
}

// The status line under the house: { status, sub }.
function statusCopy({ mode, heat, room, target, pauseTemp, xmas, lost }) {
  const gap = room === null ? 0 : target - room;
  const toGo = gap > 0.05 ? t("{gap} to go", { gap: `${gap.toFixed(1)}°` }) : null;
  const pt = `${pauseTemp.toFixed(1)}°`;
  let status;
  let sub;
  if (mode.offline) {
    status = t("No contact");
    sub = t("Showing the last known values");
  } else if (mode.kind === "paused") {
    status = t("Paused");
    sub = xmas ? t("Out carolling · cooling slowly to {temp}", { temp: pt }) : t("The house cools slowly to {temp}", { temp: pt });
  } else if (heat === "heating" || heat === "below") {
    status = heat === "heating" ? t("Heating up") : t("Below target");
    if (xmas) {
      sub = [t("Stoking the fire"), toGo, target >= 21 ? t("the snowman is sweating") : null].filter(Boolean).join(" · ");
    } else {
      sub = toGo || t("The boiler is on");
    }
  } else {
    status = xmas ? t("Warm and cosy") : t("Warm enough");
    sub = xmas ? t("Time for hot chocolate") : heat === "warm" ? t("The boiler is resting") : t("At or above target");
  }
  if (lost && !mode.offline) sub = `${sub} · ${t("no contact with the boiler")}`;
  return { status, sub };
}

// The app's hold, when it still runs: { kind, until (fake-UTC ms | null) } or null.
function activeHold(model, now, tz) {
  const hold = model.live?.hold;
  if (!hold) return null;
  if (hold.kind === "forever") return { kind: "forever", until: null };
  if (hold.kind === "hours" && hold.until) {
    const until = localFromEpoch(hold.until, tz);
    return until > now ? { kind: "hours", until } : null;
  }
  return null;
}

// "Holds until 20:30, then the schedule takes over"
function untilSwitch(nc, now) {
  return nc
    ? t("Holds until {time}, then the schedule takes over", { time: atLabel(nc.at, now) })
    : t("Holds until the schedule's next switch");
}

// The mode card: { dot, bg, title, detail, link, href }.
function modeCard({ model, now, mode, nc, hold, tz, pauseTemp, target }) {
  if (mode.offline) {
    const seen = model.live?.last_seen;
    return {
      dot: "#B42318",
      bg: OFFLINE_BG,
      title: seen ? t("No contact since {time}", { time: sinceLabel(localFromEpoch(seen, tz), now) }) : t("No contact"),
      detail: t("Your last change is sent when it's back"),
    };
  }
  const e = mode.exception;
  switch (mode.kind) {
    case "paused": {
      const hotWater = hasHotWaterControl(model);
      let detail = t("Holding {temp}", { temp: `${pauseTemp.toFixed(1)}°` });
      if (hotWater) detail += ` · ${model.pause_dhw ? t("hot water on") : t("hot water saving")}`;
      return {
        dot: "#5E6472",
        bg: PAUSED_BG,
        title: t("Paused"),
        detail,
        link: hotWater ? t("Hot water") : null,
        href: "#/programs",
      };
    }
    case "app": {
      let detail = untilSwitch(nc, now);
      if (hold?.kind === "forever") detail = t("Holds until you change it");
      else if (hold?.kind === "hours") {
        detail = t("Holds for {left}, until {time}", { left: duration((hold.until - now) / 60000), time: atLabel(hold.until, now) });
      }
      return { dot: DARK, bg: WHITE, title: t("Set by hand"), detail };
    }
    case "appException":
      return {
        dot: DARK,
        bg: AGENDA_BG,
        title: t("Set by hand"),
        detail: t("Overrides the agenda exception {name}", { name: exceptionName(e) }),
        link: t("Agenda"),
        href: "#/agenda",
      };
    case "wall":
      return { dot: DARK, bg: WHITE, title: t("Set on the wall unit"), detail: untilSwitch(nc, now) };
    case "exception": {
      if (!e) {
        // The thermostat reports an exception the app can't place (yet).
        return {
          dot: "#F2C230",
          bg: AGENDA_BG,
          title: t("Agenda exception"),
          detail: t("Holding {temp}", { temp: `${target.toFixed(1)}°` }),
          link: t("Agenda"),
          href: "#/agenda",
        };
      }
      const end = excEnd(e);
      const after = scheduledAt(model, end).key;
      const vars = { program: programLabel(model, e.temperature), time: atLabel(end, now), next: programLabel(model, after) };
      return {
        dot: program(e.temperature).color,
        bg: AGENDA_BG,
        title: t("Agenda: {name}", { name: exceptionName(e) }),
        detail: after !== e.temperature ? t("{program} until {time}, then {next}", vars) : t("{program} until {time}", vars),
        link: t("Agenda"),
        href: "#/agenda",
      };
    }
    default: {
      const key = scheduledAt(model, now).key;
      const name = t(program(key).name);
      const card = { dot: program(key).color, bg: WHITE, link: t("Schedule"), href: "#/schedule" };
      if (!nc) {
        return { ...card, title: t("Following {program}", { program: name }), detail: t("{program} all week", { program: programLabel(model, key) }) };
      }
      // "for the night" when the next program starts in the evening and runs
      // into the next day.
      const after = nextChange(model, nc.at);
      const night = new Date(nc.at).getUTCHours() >= 18 && (!after || startOfDay(after.at) > startOfDay(nc.at));
      const next = programLabel(model, nc.key);
      return {
        ...card,
        title: t("Following {program} until {time}", { program: name, time: atLabel(nc.at, now) }),
        detail: night ? t("Then {program} for the night", { program: next }) : t("Then {program}", { program: next }),
      };
    }
  }
}

// Today: the bar (week blocks with agenda stripes over them) and the list.
function today(model, now) {
  const day0 = startOfDay(now);
  const day1 = day0 + DAY_MS;
  const day = weekday(now);
  const blocks = dayBlocks(model.standard_week, day);
  const rows = dayRows(model, now);
  const singleProgram = new Set((model.standard_week || []).map((b) => b.temperature)).size <= 1;
  const list = rows.map((r, i) => {
    const notes = [];
    if (r.kind === "exception") notes.push(t("agenda"));
    if (r.carried && !singleProgram) {
      const from = carriedFrom(model.standard_week, day);
      if (from) {
        const time = minutesToHhmm(from.minute);
        notes.push(from.day === (day + 6) % 7 ? t("from {time} yesterday", { time }) : t("from {day} {time}", { day: dayName(from.day), time }));
      }
    }
    if (i === rows.length - 1) {
      const nc = nextChange(model, r.start);
      if (nc && nc.at > day1) notes.push(t("until {time}", { time: atLabel(nc.at, now) }));
    }
    return {
      key: r.start,
      when: `${minutesToHhmm((r.start - day0) / 60000)}–${minutesToHhmm((r.end - day0) / 60000)}`,
      color: program(r.key).color,
      text: programLabel(model, r.key),
      note: notes.length ? `· ${notes.join(" · ")}` : "",
      now: r.start <= now && now < r.end,
    };
  });
  const stripes = rows
    .filter((r) => r.kind === "exception")
    .map((r) => ({
      key: r.start,
      left: ((r.start - day0) / DAY_MS) * 100,
      width: ((r.end - r.start) / DAY_MS) * 100,
      light: bareBg(r.key),
      color: program(r.key).color,
    }));
  return { blocks, stripes, list, nowPct: (minuteOfDay(now) / 1440) * 100 };
}

// ── editing a value ──

// A value the user edits here (the target, the pause temperature). It follows
// the model unless the user is busy with it. send() gets it on release
// (flush) or SEND_DELAY ms after the last step (later); flush returns what
// send returned. Whatever is still waiting is sent when the screen closes.
function useEditedValue(modelValue, send) {
  const [value, setValue] = useState(modelValue);
  const latest = useRef(modelValue);
  const fromModel = useRef(modelValue);
  const pending = useRef(false);
  const dragging = useRef(false);
  const timer = useRef(null);
  const sendRef = useRef(send);
  sendRef.current = send;
  fromModel.current = modelValue;

  useEffect(() => {
    if (!dragging.current && !pending.current) {
      latest.current = modelValue;
      setValue(modelValue);
    }
  }, [modelValue]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    dragging.current = false;
    if (!pending.current) return undefined;
    pending.current = false;
    return sendRef.current(latest.current);
  }, []);

  useEffect(() => flush, [flush]);

  const edit = useCallback((v) => {
    latest.current = v;
    pending.current = true;
    setValue(v);
  }, []);

  const later = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SEND_DELAY);
  }, [flush]);

  // Drop an unsent change and show the model's value again.
  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    dragging.current = false;
    pending.current = false;
    latest.current = fromModel.current;
    setValue(fromModel.current);
  }, []);

  // A drag starts: send on the release, wherever it happens.
  const grab = useCallback(() => {
    dragging.current = true;
    clearTimeout(timer.current);
    window.addEventListener("pointerup", flush, { once: true });
    window.addEventListener("pointercancel", flush, { once: true });
  }, [flush]);

  return { value, latest, dragging, edit, later, flush, cancel, grab };
}

// ── screen ──

// The visible height, kept current (rotation, browser toolbars).
function useViewportHeight() {
  const read = () => (typeof window === "undefined" ? 800 : window.visualViewport?.height || window.innerHeight);
  const [height, setHeight] = useState(read);
  useEffect(() => {
    const on = () => setHeight(read());
    window.addEventListener("resize", on);
    window.visualViewport?.addEventListener("resize", on);
    return () => {
      window.removeEventListener("resize", on);
      window.visualViewport?.removeEventListener("resize", on);
    };
  }, []);
  return height;
}

export default function Home({ theme }) {
  const viewportHeight = useViewportHeight();
  const { model, actions, now } = useStore();
  const tz = model.location?.timezone;
  const xmas = theme === "christmas";
  const live = model.live || {};
  const baseMode = homeMode(model, now);
  const paused = baseMode.kind === "paused";
  const [shakes, setShakes] = useState(0);
  const [sliderFocus, setSliderFocus] = useState(false);

  const target = useEditedValue(tenthsToC(model.target_temperature) ?? 18, (v) =>
    Math.round(v * 10) !== model.target_temperature ? actions.setTarget(v).catch(() => {}) : undefined
  );
  const pause = useEditedValue(tenthsToC(model.pause_setpoint) ?? 16, (v) =>
    Math.round(v * 10) !== model.pause_setpoint ? actions.savePause({ setpoint: v }).catch(() => {}) : undefined
  );

  // A change still being made (dragged, or waiting for the send delay) already
  // counts as a manual change, so the hold choices and "Back to schedule" show
  // at once instead of after the save.
  const editing = !paused && Math.round(target.value * 10) !== model.target_temperature;
  const mode =
    editing && baseMode.kind !== "app" && baseMode.kind !== "appException"
      ? { ...baseMode, kind: baseMode.exception ? "appException" : "app" }
      : baseMode;

  const room = tenthsToC(model.room_temperature);
  const shown = paused ? pause.value : target.value;
  const indoor = room === null ? "—" : room.toFixed(1);
  const heat = heatState(model, room, shown);
  const smoke = !mode.offline && heat === "heating";
  const level = paused ? 1 : room === null ? 0 : clamp((room - 14) / Math.max(0.1, shown - 14), 0, 1);
  const { status, sub } = statusCopy({ mode, heat, room, target: shown, pauseTemp: pause.value, xmas, lost: live.boiler_mode === "lost" });

  const nc = nextChange(model, now);
  const hold = mode.kind === "app" ? activeHold(model, now, tz) : null;
  const card = modeCard({ model, now, mode, nc, hold, tz, pauseTemp: pause.value, target: target.value });
  const day = today(model, now);

  // The slider's mark: what the schedule (or the agenda) asks for now.
  const scheduled = scheduledAt(model, now);
  const markTenths = model.predefined_temperatures?.[scheduled.key];
  const hasMark = markTenths !== undefined && markTenths !== null;
  const markPct = hasMark ? clamp(((markTenths / 10 - MIN_TARGET) / (MAX_TARGET - MIN_TARGET)) * 100, 0, 100) : 0;
  const markLabel = scheduled.exception
    ? t("agenda {temp}", { temp: programDeg(markTenths) })
    : t("schedule {temp}", { temp: programDeg(markTenths) });
  const pct = ((target.value - MIN_TARGET) / (MAX_TARGET - MIN_TARGET)) * 100;

  const showHold = !mode.offline && (mode.kind === "app" || mode.kind === "wall");
  const holdKind = hold ? hold.kind : "next";
  const overridden = mode.kind === "app" || mode.kind === "wall" || mode.kind === "appException";
  const sending = live.synced === false && live.online === true;

  // "Wed 9 Dec, 16:40 · 4° outside · 15 nights to Christmas"
  const headParts = [cap(t("{date}, {time}", { date: shortDate(now), time: hhmm(now) }))];
  if (model.outside_source && model.outside_temperature !== null && model.outside_temperature !== undefined) {
    const out = t("{temp} outside", { temp: `${Math.round(model.outside_temperature / 10)}°` });
    headParts.push(model.outside_source === "boiler" ? `${out} ${t("(boiler sensor)")}` : out);
  }
  const countdown = xmas ? christmasCount(now) : null;
  if (countdown) headParts.push(countdown);

  const melt = meltAt(shown);
  const sceneLabel = [
    `${t("Christmas scene.")} ${t("Inside {temp} degrees", { temp: indoor })}`,
    smoke ? t("smoke from the chimney") : null,
    melt > 0.6 ? t("the snowman is melting") : null,
  ]
    .filter(Boolean)
    .join(", ");

  // ── handlers ──

  const run = (promise) => Promise.resolve(promise).catch(() => {});
  const nudgeTarget = (delta) => {
    target.edit(clamp(snap(target.latest.current + delta), MIN_TARGET, MAX_TARGET));
    target.later();
  };
  const nudgePause = (delta) => {
    pause.edit(clamp(snap(pause.latest.current + delta), MIN_PAUSE, MAX_PAUSE));
    pause.later();
  };
  const onSlide = (e) => {
    target.edit(clamp(snap(parseFloat(e.target.value)), MIN_TARGET, MAX_TARGET));
    // Keyboard and assistive tech change it without a drag: send after a pause
    // (a key release sends at once).
    if (!target.dragging.current) target.later();
  };
  const onSliderFocus = (e) => {
    let visible = true;
    try {
      visible = e.target.matches(":focus-visible");
    } catch {
      /* no :focus-visible: show the ring */
    }
    setSliderFocus(visible);
  };
  // A hold keeps the thermostat's current target: send a waiting change first.
  const chooseHold = (choose) => run(Promise.resolve(target.flush()).then(choose));
  // Pausing or going back to the schedule makes a waiting target change moot.
  const onPause = () => {
    target.cancel();
    run(actions.pause());
  };
  const onBack = () => {
    target.cancel();
    run(actions.resume());
  };
  const onResume = () => {
    run(pause.flush());
    run(actions.resume());
  };

  const holdOptions = [
    {
      kind: "next",
      label: nc && nc.at - now < DAY_MS ? t("Until {time}", { time: hhmm(nc.at) }) : t("Until next change"),
      choose: () => actions.setHold("next"),
    },
    { kind: "hours", label: t("For 3 hours"), choose: () => actions.setHold("hours", 3) },
    { kind: "forever", label: t("Until I change"), choose: () => actions.setHold("forever") },
  ];

  const bigButton = { height: 48, borderRadius: 16, fontSize: 14, fontWeight: 500 };
  const quietButton = { ...bigButton, border: `1px solid ${LINE}`, background: "transparent", color: INK };

  // The house or scene gets the height that is left once the controls fit
  // above the bottom navigation, so on short phones (a browser toolbar at the
  // bottom, Android's button bar) the controls never need a scroll. svh is the
  // height with every browser toolbar shown. Measured: header, card chrome,
  // target, slider, a two-line mode line, buttons and the nav take ~460 px;
  // the hold choices 54, the "Sending…" line 18.
  const reserved = 460 + (showHold ? 54 : 0) + (sending ? 18 : 0);
  const visualHeight = `clamp(96px, calc(100svh - ${reserved}px), ${xmas ? 290 : 220}px)`;
  // Too short even for a small picture (the smallest phones with toolbars):
  // drop it and show the room temperature as a number instead.
  const compact = viewportHeight - reserved < 96;
  const iconLink = {
    width: 44,
    height: 44,
    flexShrink: 0,
    borderRadius: "50%",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: SOFT,
    textDecoration: "none",
  };

  return (
    <>
      <header
        className="ts-header"
        style={{ paddingTop: "calc(14px + var(--safe-top))", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}
      >
        <div style={{ minWidth: 0 }}>
          <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: 24, fontWeight: 600 }}>{tc("screen", "Home")}</h1>
          <div style={{ marginTop: 2, fontSize: 12, color: MUTED, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {headParts.join(" · ")}
          </div>
        </div>
        {live.online === true || live.online === false ? (
          <div
            style={{
              height: 30,
              padding: "0 12px",
              borderRadius: 15,
              background: WHITE,
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              color: SOFT,
              flexShrink: 0,
            }}
          >
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: live.online ? "#1F9D6B" : "#B42318" }} />
            {live.online ? t("Online") : t("Offline")}
          </div>
        ) : null}
      </header>

      <section style={{ position: "relative", overflow: "hidden", margin: "10px 16px 0", padding: "12px 12px 6px", background: WHITE, borderRadius: 28 }}>
        {compact ? null : xmas ? (
          <ChristmasScene
            indoor={indoor}
            level={level}
            smoke={smoke}
            melt={melt}
            label={`${sceneLabel}.`}
            onShake={() => setShakes((n) => n + 1)}
            height={visualHeight}
          />
        ) : (
          <div style={{ display: "flex", justifyContent: "center" }}>
            <House
              indoor={indoor}
              level={level}
              fill={paused ? "#D5D9E2" : mode.offline ? "var(--bD6D9E0, #D6D9E0)" : "#FF9A5C"}
              dashed={mode.offline}
              smoke={smoke}
              height={visualHeight}
              label={t("Inside {temp} degrees, {status}", { temp: indoor, status })}
            />
          </div>
        )}
        <div style={{ marginTop: 4, display: "flex", alignItems: "center", gap: 8 }}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke={smoke ? "#C2410C" : "#8B919C"}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            style={{ flexShrink: 0, marginLeft: 6 }}
          >
            <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 1 1.5 2 2 3 2-.5-2.5-1-4.5 0-7z" />
          </svg>
          {compact ? (
            <span style={{ fontFamily: "var(--font-display)", fontSize: 26, fontWeight: 700, flexShrink: 0 }} aria-label={t("Inside {temp} degrees", { temp: indoor })}>
              {indoor}°
            </span>
          ) : null}
          <div style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 1.3 }}>
            <span style={{ fontWeight: 600 }}>{status}</span>
            {sub ? <span style={{ color: MUTED }}> · {sub}</span> : null}
          </div>
          <a href="#/history" style={iconLink} aria-label={t("History")} title={t("History")}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 19V5M4 19h16M8 15l4-5 3 3 5-6" />
            </svg>
          </a>
          {live.boiler_mode !== "onoff" ? (
            <a href="#/boiler" style={iconLink} aria-label={t("Boiler")} title={t("Boiler")}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 1 1.5 2 2 3 2-.5-2.5-1-4.5 0-7z" />
              </svg>
            </a>
          ) : null}
        </div>
      </section>

      {!paused ? (
        <section style={{ padding: "12px 24px 0" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <button
              type="button"
              aria-label={t("Half a degree cooler")}
              disabled={target.value <= MIN_TARGET}
              onClick={() => nudgeTarget(-STEP)}
              style={{ width: 52, height: 52, borderRadius: "50%", border: "none", background: WHITE, color: INK, fontSize: 26 }}
            >
              −
            </button>
            <div aria-live="polite" style={{ fontFamily: "var(--font-display)", fontSize: 40, fontWeight: 700, lineHeight: 1.05 }}>
              <span className="ts-sr">{t("Set to")} </span>
              {target.value.toFixed(1)}°
            </div>
            <button
              type="button"
              aria-label={t("Half a degree warmer")}
              disabled={target.value >= MAX_TARGET}
              onClick={() => nudgeTarget(STEP)}
              style={{ width: 52, height: 52, borderRadius: "50%", border: "none", background: DARK, color: "#FFFFFF", fontSize: 26 }}
            >
              +
            </button>
          </div>
          <label style={{ display: "block", position: "relative", height: 40, marginTop: 4 }}>
            <span className="ts-sr">{t("Target temperature, 5 to 30 degrees")}</span>
            <span style={{ position: "absolute", left: 0, right: 0, top: 14, height: 12, borderRadius: 6, background: "var(--bE1E4EA, #E1E4EA)" }} />
            <span style={{ position: "absolute", left: 0, top: 14, height: 12, borderRadius: 6, background: "#FF9A5C", width: `${pct}%` }} />
            {hasMark ? (
              <span aria-hidden="true" style={{ position: "absolute", top: 10, left: `${markPct}%`, width: 2, height: 20, background: INK, opacity: 0.35 }} />
            ) : null}
            <input
              type="range"
              min={MIN_TARGET}
              max={MAX_TARGET}
              step={STEP}
              value={target.value}
              aria-valuetext={t("{temp} degrees", { temp: target.value.toFixed(1) })}
              onChange={onSlide}
              onPointerDown={target.grab}
              onTouchStart={target.grab}
              onPointerUp={target.flush}
              onTouchEnd={target.flush}
              onKeyUp={target.flush}
              onFocus={onSliderFocus}
              onBlur={() => {
                setSliderFocus(false);
                target.flush();
              }}
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", margin: 0, opacity: 0, cursor: "pointer" }}
            />
            <span
              style={{
                position: "absolute",
                top: 4,
                width: 32,
                height: 32,
                marginLeft: -16,
                borderRadius: "50%",
                background: WHITE,
                border: "3px solid var(--l17181C, #17181C)",
                boxSizing: "border-box",
                pointerEvents: "none",
                left: `${pct}%`,
                outline: sliderFocus ? "3px solid #2563EB" : "none",
                outlineOffset: 4,
              }}
            />
          </label>
          <div aria-hidden="true" style={{ position: "relative", height: 16, fontSize: 12, color: MUTED }}>
            <span style={{ position: "absolute", left: 0 }}>5°</span>
            {hasMark ? (
              <span style={{ position: "absolute", left: `${markPct}%`, transform: "translateX(-50%)", whiteSpace: "nowrap" }}>{markLabel}</span>
            ) : null}
            <span style={{ position: "absolute", right: 0 }}>30°</span>
          </div>
        </section>
      ) : (
        <section style={{ margin: "12px 16px 0", padding: "10px 16px", background: PAUSED_BG, borderRadius: 22 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{t("Pause temperature")}</div>
              <div style={{ fontSize: 12, color: SOFT, marginTop: 2 }}>5–20°</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", background: WHITE, borderRadius: 14, flexShrink: 0 }}>
              <button
                type="button"
                aria-label={t("Pause temperature half a degree cooler")}
                disabled={pause.value <= MIN_PAUSE}
                onClick={() => nudgePause(-STEP)}
                style={{ width: 44, height: 44, border: "none", background: "transparent", fontSize: 20, color: INK }}
              >
                −
              </button>
              <span aria-live="polite" style={{ width: 56, textAlign: "center", fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 600 }}>
                {pause.value.toFixed(1)}°
              </span>
              <button
                type="button"
                aria-label={t("Pause temperature half a degree warmer")}
                disabled={pause.value >= MAX_PAUSE}
                onClick={() => nudgePause(STEP)}
                style={{ width: 44, height: 44, border: "none", background: "transparent", fontSize: 20, color: INK }}
              >
                +
              </button>
            </div>
          </div>
        </section>
      )}

      <section style={{ padding: "8px 16px 0" }}>
        <div style={{ minHeight: 44, padding: "6px 14px", borderRadius: 16, display: "flex", alignItems: "center", gap: 10, background: card.bg }}>
          <span style={{ width: 9, height: 9, flexShrink: 0, borderRadius: "50%", background: card.dot }} />
          <div style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.35 }}>
            <span style={{ fontWeight: 600 }}>{card.title}</span>
            {card.detail ? <span style={{ color: SOFT }}> · {card.detail}</span> : null}
          </div>
          {card.link ? (
            <a
              href={card.href}
              style={{ minHeight: 44, display: "flex", alignItems: "center", fontSize: 13, fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap" }}
            >
              {card.link}
            </a>
          ) : null}
        </div>
        {sending ? (
          <div role="status" style={{ fontSize: 12, color: MUTED, padding: "4px 14px 0" }}>
            {t("Sending to the thermostat…")}
          </div>
        ) : null}
      </section>

      {showHold ? (
        <section style={{ padding: "10px 24px 0" }}>
          <div role="radiogroup" aria-label={t("Keep {temp}", { temp: `${target.value.toFixed(1)}°` })} style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            {holdOptions.map((o) => {
              const on = holdKind === o.kind;
              return (
                <button
                  key={o.kind}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    if (!on) chooseHold(o.choose);
                  }}
                  style={{
                    height: 44,
                    padding: "0 4px",
                    borderRadius: 14,
                    border: on ? "none" : `1px solid ${LINE}`,
                    background: on ? DARK : WHITE,
                    color: on ? "#FFFFFF" : INK,
                    fontSize: 13,
                    fontWeight: 500,
                  }}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      <section
        style={{
          padding: "10px 24px 0",
          display: "grid",
          gap: 8,
          gridTemplateColumns: overridden ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)",
        }}
      >
        {paused ? (
          <button type="button" onClick={onResume} style={{ ...bigButton, border: "none", background: DARK, color: "#FFFFFF" }}>
            {t("Resume schedule")}
          </button>
        ) : (
          <button type="button" onClick={onPause} style={quietButton}>
            {t("Pause")}
          </button>
        )}
        {overridden && !paused ? (
          <button type="button" onClick={onBack} style={quietButton}>
            {t("Back to schedule")}
          </button>
        ) : null}
      </section>

      <section style={{ margin: "16px 16px 0", padding: 16, background: WHITE, borderRadius: 24 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{t("Today")}</h2>
          <a href="#/schedule" style={{ minHeight: 44, display: "flex", alignItems: "center", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>
            {t("Edit schedule")} →
          </a>
        </div>
        <div aria-hidden="true" style={{ position: "relative", marginTop: 4, height: 28, display: "flex", gap: 2 }}>
          {day.blocks.map((b, i) => {
            const first = i === 0;
            const last = i === day.blocks.length - 1;
            const radius = first && last ? "8px" : first ? "8px 2px 2px 8px" : last ? "2px 8px 8px 2px" : "2px";
            return <div key={b.start} style={{ flex: `${b.end - b.start} 1 0%`, minWidth: 0, background: program(b.key).bg, borderRadius: radius }} />;
          })}
          {day.stripes.map((s) => (
            <div
              key={s.key}
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${s.left}%`,
                width: `${s.width}%`,
                borderRadius: 4,
                border: "2px solid var(--l17181C, #17181C)",
                boxSizing: "border-box",
                background: `repeating-linear-gradient(135deg, ${s.light} 0 4px, ${s.color} 4px 6px)`,
              }}
            />
          ))}
          <div
            style={{
              position: "absolute",
              left: `${day.nowPct}%`,
              top: -4,
              bottom: -4,
              width: 3,
              marginLeft: -1,
              background: INK,
              borderRadius: 2,
            }}
          />
        </div>
        <div aria-hidden="true" style={{ marginTop: 6, display: "flex", justifyContent: "space-between", fontSize: 11, color: MUTED }}>
          <span>00</span>
          <span>06</span>
          <span>12</span>
          <span>18</span>
          <span>24</span>
        </div>
        <ul style={{ margin: "8px 0 0", padding: 0, listStyle: "none", fontSize: 13 }}>
          {day.list.map((d, i) => (
            <li
              key={d.key}
              aria-current={d.now ? "time" : undefined}
              style={{
                minHeight: 40,
                display: "flex",
                alignItems: "center",
                gap: 10,
                borderBottom: i < day.list.length - 1 ? "1px solid var(--lECEEF3, #ECEEF3)" : "none",
                fontWeight: d.now ? 600 : undefined,
              }}
            >
              <span style={{ width: 92, flexShrink: 0, color: d.now ? INK : MUTED }}>{d.when}</span>
              <span style={{ width: 10, height: 10, flexShrink: 0, borderRadius: 3, background: d.color }} />
              <span style={{ flex: 1 }}>
                {d.text} <span style={{ color: MUTED, fontWeight: 400 }}>{d.note}</span>
              </span>
              <span style={{ fontSize: 12 }}>{d.now ? t("now") : ""}</span>
            </li>
          ))}
        </ul>
      </section>

      {xmas ? (
        <>
          {/* room for the garland above the navigation */}
          <div style={{ height: 24 }} />
          <Snowfall shakes={shakes} />
          <Garland />
        </>
      ) : null}
    </>
  );
}
