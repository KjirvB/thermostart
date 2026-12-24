// History screen logic: the /history buckets as a chart series, the axis
// labels, and the headline and "Worth knowing" rows (from /moments for 24
// hours, from the buckets for 7 and 30 days). Only facts the data shows.
//
// Times in a series are epoch seconds; they are shown in the thermostat's
// own clock via localFromEpoch() ("fake UTC" ms, read with getUTC*).
import { t } from "./i18n.js";
import { DAY_NAMES, MONTHS_SHORT, dayAbbr, degC, duration, hhmm } from "./format.js";
import { DAY_MS, localFromEpoch, program, startOfDay, weekday } from "./schedule.js";

export const RANGES = [
  { value: "24h", label: "24 hours", bucket: 900 },
  { value: "7d", label: "7 days", bucket: 3600 },
  { value: "30d", label: "30 days", bucket: 14400 },
];

export function bucketNote(seconds) {
  if (seconds === 900) return t("Each point is a 15-minute average.");
  if (seconds === 3600) return t("Each point is a 1-hour average.");
  if (seconds === 14400) return t("Each point is a 4-hour average.");
  return t("Each point is a {n}-minute average.", { n: Math.round(seconds / 60) });
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// API answer -> {range, start, end, bucket, fetchedAt, points: [{t0, t1, room, target}]}.
// The last bucket is still filling, so the series ends now.
export function toSeries(data, fetchedAt) {
  const bucket = data.bucket_seconds;
  const start = data.start_ts;
  const room = Array.isArray(data.room) ? data.room : [];
  const target = Array.isArray(data.target) ? data.target : [];
  const n = Math.min(room.length, target.length);
  const lastStart = start + Math.max(0, n - 1) * bucket;
  // Clamp "now" into the last bucket in case the browser clock is off.
  const end = Math.min(lastStart + bucket, Math.max(lastStart + Math.min(bucket / 2, 300), fetchedAt));
  const points = [];
  for (let i = 0; i < n; i++) {
    const t0 = start + i * bucket;
    points.push({ t0, t1: Math.min(t0 + bucket, end), room: num(room[i]), target: num(target[i]) });
  }
  return { range: data.range, start, end, bucket, fetchedAt, points };
}

export const hasRoomData = (series) => !!series && series.points.some((p) => p.room !== null);

// ── labels ──

const dayShort3 = (ms) => dayAbbr(weekday(ms));
const dayMonth = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${t(MONTHS_SHORT[d.getUTCMonth()])}`;
};
// "Tue" for 7 days, "28 Nov" for 30 days.
const dayLabel = (range, ms) => (range === "30d" ? dayMonth(ms) : dayShort3(ms));

export function bucketTime(range, localMs) {
  if (range === "7d") return `${dayShort3(localMs)} ${hhmm(localMs)}`;
  if (range === "30d") return `${dayMonth(localMs)} ${hhmm(localMs)}`;
  return hhmm(localMs);
}

// "15:30 · room 18.0° · target 18.5°"
export function tipText(series, p, timeZone) {
  const parts = [bucketTime(series.range, localFromEpoch(p.t0, timeZone))];
  if (p.room !== null) parts.push(t("room {v}", { v: degC(p.room) }));
  if (p.target !== null) parts.push(t("target {v}", { v: degC(p.target) }));
  if (parts.length === 1) parts.push(t("no data"));
  return parts.join(" · ");
}

// Axis labels [{label, frac}], frac 0..1 across the chart. 24 hours: every
// 6 hours back from now, then "now". 7 days: each local midnight. 30 days:
// every 7th local midnight.
export function axisTicks(series, timeZone) {
  const { start, end, range } = series;
  const span = Math.max(1, end - start);
  if (range !== "7d" && range !== "30d") {
    return [24, 18, 12, 6]
      .map((hours) => {
        const at = end - hours * 3600;
        return { label: hhmm(localFromEpoch(at, timeZone)), frac: Math.max(0, (at - start) / span) };
      })
      .concat([{ label: t("now"), frac: 1 }]);
  }
  // Offset of the thermostat's clock from UTC (s) at an epoch, for turning a
  // local midnight back into an epoch (twice, for a DST change in between).
  const offset = (epoch) => localFromEpoch(epoch, timeZone) / 1000 - Math.floor(epoch);
  const toEpoch = (localMs) => localMs / 1000 - offset(localMs / 1000 - offset(start));
  const every = range === "30d" ? 7 : 1;
  const out = [];
  for (let day = startOfDay(localFromEpoch(start, timeZone)) + DAY_MS; out.length < 40; day += every * DAY_MS) {
    const epoch = toEpoch(day);
    if (epoch > end) break;
    out.push({ label: dayLabel(range, day), frac: (epoch - start) / span });
  }
  return out;
}

// ── facts from the buckets ──

// Averages over the buckets that have both values, the coolest and warmest
// bucket, daily averages of the days with at least half their buckets, and
// the time the room was more than 0.5° under target.
export function summarize(series, timeZone) {
  let all = 0;
  let count = 0;
  let sumRoom = 0;
  let sumTarget = 0;
  let both = 0;
  let under = 0;
  let coolest = null;
  let warmest = null;
  const days = new Map();
  for (const p of series.points) {
    if (p.room === null) continue;
    all += p.room;
    count += 1;
    if (!coolest || p.room < coolest.room) coolest = p;
    if (!warmest || p.room > warmest.room) warmest = p;
    const day = startOfDay(localFromEpoch(p.t0, timeZone));
    const d = days.get(day) || { day, sum: 0, n: 0 };
    d.sum += p.room;
    d.n += 1;
    days.set(day, d);
    if (p.target !== null) {
      both += 1;
      sumRoom += p.room;
      sumTarget += p.target;
      if (p.room < p.target - 0.5) under += 1;
    }
  }
  const perDay = Math.round(86400 / series.bucket);
  const fullDays = [...days.values()].filter((d) => d.n * 2 >= perDay).map((d) => ({ day: d.day, avg: d.sum / d.n }));
  return {
    count,
    avgRoom: both ? sumRoom / both : count ? all / count : null,
    avgTarget: both ? sumTarget / both : null,
    underSeconds: under * series.bucket,
    coolest,
    warmest,
    fullDays,
  };
}

// "On average the room was 17.7°, just under the planned 17.9°."
export function averageHeadline(s) {
  if (s.avgRoom === null) return "";
  const r = Math.round(s.avgRoom * 10);
  const room = degC(r / 10);
  if (s.avgTarget === null) return t("On average the room was {room}.", { room });
  const g = Math.round(s.avgTarget * 10);
  const target = degC(g / 10);
  const diff = (r - g) / 10;
  const d = degC(Math.abs(diff));
  if (diff === 0) return t("On average the room was {room}, right on the planned {target}.", { room, target });
  if (diff < 0 && diff > -0.5) return t("On average the room was {room}, just under the planned {target}.", { room, target });
  if (diff < 0) return t("On average the room was {room}, {d} under the planned {target}.", { room, d, target });
  if (diff < 0.5) return t("On average the room was {room}, just above the planned {target}.", { room, target });
  return t("On average the room was {room}, {d} above the planned {target}.", { room, d, target });
}

// 7 and 30 days: warmest and coolest day, coldest bucket, time under target.
// Rows: [{when, text}]; when null = a fact about the whole period.
export function periodRows(series, s, timeZone) {
  const rows = [];
  const { range } = series;
  if (s.fullDays.length >= 2) {
    const warm = s.fullDays.reduce((a, b) => (b.avg > a.avg ? b : a));
    const cool = s.fullDays.reduce((a, b) => (b.avg < a.avg ? b : a));
    if (warm.day !== cool.day) {
      rows.push({ when: dayLabel(range, warm.day), text: t("Warmest day inside, {v} on average", { v: degC(warm.avg) }) });
      rows.push({ when: dayLabel(range, cool.day), text: t("Coolest day inside, {v} on average", { v: degC(cool.avg) }) });
    }
  }
  if (s.coolest) {
    const from = localFromEpoch(s.coolest.t0, timeZone);
    const to = localFromEpoch(s.coolest.t1, timeZone);
    rows.push({
      when: dayLabel(range, from),
      text: t("Coldest: {v} on average between {from} and {to}", { v: degC(s.coolest.room), from: hhmm(from), to: hhmm(to) }),
    });
  }
  if (s.avgTarget !== null) {
    rows.push({
      when: null,
      text:
        s.underSeconds > 0
          ? t("Over half a degree under target for {time}, warm-ups included", { time: duration(s.underSeconds / 60) })
          : t("Never more than half a degree under target"),
    });
  }
  return rows;
}

// ── 24 hours: notable moments ──

const who = (key) => (key ? t(program(key).name) : t("the heating"));

function minutesText(m) {
  const n = Math.max(0, Math.round(m || 0));
  if (n < 60) return n === 1 ? t("1 minute") : t("{n} minutes", { n });
  return duration(n);
}

function outcomeSentence(e, at) {
  if (e.kind === "reached") {
    return t("Warm by {time}, {minutes} after {program} started.", {
      time: at(e.t),
      minutes: minutesText(e.minutes),
      program: who(e.program),
    });
  }
  return t("Didn't reach {setpoint} after {program} started: the room got to {best}.", {
    setpoint: degC(e.setpoint),
    program: who(e.program),
    best: degC(e.best),
  });
}

function eventText(e) {
  switch (e.kind) {
    case "heating_started":
      return e.program
        ? t("{program} started at {room}", { program: t(program(e.program).name), room: degC(e.room) })
        : t("The heating started at {room}", { room: degC(e.room) });
    case "reached":
      return t("Reached {setpoint}, {minutes} later", { setpoint: degC(e.setpoint), minutes: minutesText(e.minutes) });
    case "not_reached":
      return t("Didn't reach {setpoint} (got to {best})", { setpoint: degC(e.setpoint), best: degC(e.best) });
    // The room stayed 1° or more below the setpoint for 20+ minutes while the
    // boiler burned (server rule, research/DROPS.md).
    case "cold_despite_heating":
      return t("Stayed cold while heating ({room} for {minutes}). Door or window open?", {
        room: degC(e.room),
        minutes: minutesText(e.minutes),
      });
    default:
      return null;
  }
}

// moments: the /moments answer, or null when it failed or isn't there.
// Headline: the latest warm-up's outcome plus the coolest moment; without
// one, the average from the chart. Rows: the events; without any, the
// coolest and warmest moment. cool and warm: those two as { t, room }, to the
// minute when the server knows them, else the chart's bucket.
export function dayFacts(s, moments, timeZone) {
  const at = (epoch) => hhmm(localFromEpoch(epoch, timeZone));
  const ok = !!moments && moments.available !== false && Array.isArray(moments.events);
  const events = ok ? moments.events.filter((e) => e && typeof e.t === "number") : [];

  const outcome = [...events].reverse().find((e) => e.kind === "reached" || e.kind === "not_reached");
  const cool = ok && moments.coolest ? moments.coolest : s.coolest && { t: s.coolest.t0, room: s.coolest.room };
  const warm = ok && moments.warmest ? moments.warmest : s.warmest && { t: s.warmest.t0, room: s.warmest.room };
  // lead: the one line v2 shows on Home.
  const lead = outcome ? outcomeSentence(outcome, at) : averageHeadline(s);
  let headline = lead;
  if (outcome) {
    if (moments.coolest) {
      headline += ` ${t("Coolest was {v} at {time}.", { v: degC(moments.coolest.room), time: at(moments.coolest.t) })}`;
    }
  }

  let rows = events
    .map((e) => ({ when: at(e.t), text: eventText(e) }))
    .filter((r) => r.text);
  if (!rows.length) {
    const extremes = [];
    if (cool) extremes.push({ t: cool.t, text: t("Coolest, {v}", { v: degC(cool.room) }) });
    if (warm && (!cool || warm.t !== cool.t)) extremes.push({ t: warm.t, text: t("Warmest, {v}", { v: degC(warm.room) }) });
    rows = extremes.sort((a, b) => a.t - b.t).map((x) => ({ when: at(x.t), text: x.text }));
  }
  // Brief dips (1° within 10 minutes, back soon: mostly an outside door) are
  // normal here; only counted.
  if (ok && moments.brief_dips > 0) {
    rows = [...rows, { when: "", text: t("Short dips: {n}", { n: moments.brief_dips }) }];
  }
  return { lead, headline, rows, cool, warm };
}
