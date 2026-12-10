// Helpers for the Agenda and the exception editor. Times are "fake UTC" ms in
// the thermostat's own clock (see schedule.js): read them with getUTC*().
import { t } from "../i18n.js";
import { dayName, duration, hhmm, MONTHS, shortDate } from "../format.js";
import { carriedFrom, DAY_MS, excEnd, excStart, program, startOfDay, toExcTime, WEEK_MINUTES, weekday } from "../schedule.js";

export const MINUTE = 60000;
export const HOUR = 60 * MINUTE;

const pad = (n) => String(n).padStart(2, "0");

// 160 -> "16°", 185 -> "18.5°" (the design drops a trailing .0)
export function tempLabel(tenths) {
  if (tenths === null || tenths === undefined || Number.isNaN(tenths)) return "—";
  return `${tenths % 10 === 0 ? tenths / 10 : (tenths / 10).toFixed(1)}°`;
}

// "Comfort 19°"
export function programLabel(model, key) {
  return `${t(program(key).name)} ${tempLabel(model.predefined_temperatures?.[key])}`;
}

// The exception's name, or its program's name when it has none.
export function excName(e) {
  const name = e.description ? String(e.description).trim() : "";
  return name || t(program(e.temperature).name);
}

// "Sat 12 Dec"; with the year when it is far from now ("Sun 6 Dec 2025").
export function dateLabel(ms, now) {
  const s = shortDate(ms);
  return Math.abs(ms - now) > 180 * DAY_MS ? `${s} ${new Date(ms).getUTCFullYear()}` : s;
}

// Like dateLabel, but "Today", "Tomorrow" or "Yesterday" when it fits
// (lower: "today" etc., for use inside a sentence).
export function dayLabel(ms, now, lower = false) {
  const diff = Math.floor(ms / DAY_MS) - Math.floor(now / DAY_MS);
  if (diff === 0) return lower ? t("today") : t("Today");
  if (diff === 1) return lower ? t("tomorrow") : t("Tomorrow");
  if (diff === -1) return lower ? t("yesterday") : t("Yesterday");
  return dateLabel(ms, now);
}

// "Saturday 12 December" (with the year when it isn't this year)
export function longDayLabel(ms, now) {
  const d = new Date(ms);
  const s = t("{weekday} {day} {month}", { weekday: dayName(weekday(ms)), day: d.getUTCDate(), month: t(MONTHS[d.getUTCMonth()]) });
  return d.getUTCFullYear() === new Date(now).getUTCFullYear() ? s : `${s} ${d.getUTCFullYear()}`;
}

// An end at midnight reads as 24:00 of the day before.
export function endParts(endMs) {
  if (endMs % DAY_MS === 0) return { day: endMs - DAY_MS, time: "24:00" };
  return { day: endMs, time: hhmm(endMs) };
}

// "Sat 12 Dec, 10:00 → 16:00", "Thu 24 Dec, 10:00 → Sun 27 Dec, 18:00".
// inline: "today 09:00 → 17:00" (for the running exception's line).
export function rangeLabel(startMs, endMs, now, inline = false) {
  const end = endParts(endMs);
  const sep = inline ? " " : ", ";
  const from = `${dayLabel(startMs, now, inline)}${sep}${hhmm(startMs)}`;
  if (startOfDay(end.day) === startOfDay(startMs)) return `${from} → ${end.time}`;
  return `${from} → ${dayLabel(end.day, now, inline)}${sep}${end.time}`;
}

// "20 min left", "3 h 10 min left", "4 days left"
export function leftLabel(minutes) {
  if (minutes >= 2 * 1440) return t("{n} days left", { n: Math.round(minutes / 1440) });
  return t("{time} left", { time: duration(minutes) });
}

// ── dates for <input type="date"> / <input type="time"> ──

export function isoDate(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// "2026-12-24" -> fake-UTC ms of that day, or null (also for 2026-02-31).
export function parseIsoDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  if (!m) return null;
  const year = Number(m[1]);
  if (year < 2000 || year > 2099) return null;
  const ms = Date.UTC(year, Number(m[2]) - 1, Number(m[3]));
  return isoDate(ms) === s ? ms : null;
}

// "17:30" -> ms after midnight, or null
export function parseTime(s) {
  const m = /^(\d{2}):(\d{2})/.exec(s || "");
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * HOUR + min * MINUTE;
}

// ── calendar ──

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

// Day numbers (1..31) of a month that an exception touches.
export function exceptionDays(exceptions, year, month) {
  const first = Date.UTC(year, month, 1);
  const count = daysInMonth(year, month);
  const days = new Set();
  for (const e of exceptions || []) {
    const s = excStart(e);
    const en = excEnd(e);
    if (en <= first || s >= first + count * DAY_MS) continue;
    for (let d = 1; d <= count; d++) {
      const day0 = first + (d - 1) * DAY_MS;
      if (s < day0 + DAY_MS && en > day0) days.add(d);
    }
  }
  return days;
}

// For a day whose first block began earlier: "from 20:30 the day before" (or
// "from Fri 4 Dec 20:30"), where the program running at 00:00 took over: its
// week switch, or the end of an exception after it. "" when it began at 00:00.
export function carriedNote(model, day0) {
  const day = weekday(day0);
  const from = carriedFrom(model.standard_week, day);
  if (!from) return "";
  const back = ((day * 1440 - (from.day * 1440 + from.minute)) % WEEK_MINUTES + WEEK_MINUTES) % WEEK_MINUTES || WEEK_MINUTES;
  let began = day0 - back * MINUTE;
  for (const e of model.exceptions || []) {
    const end = excEnd(e);
    if (end > began && end <= day0) began = end;
  }
  if (began >= day0) return "";
  if (startOfDay(began) === day0 - DAY_MS) return t("from {time} the day before", { time: hhmm(began) });
  return t("from {date} {time}", { date: shortDate(began), time: hhmm(began) });
}

// Exceptions cut to the parts where they count: where two overlap, the first
// in the list wins, as on the server. (schedule.js dayRows() lays a later
// start over an earlier one whatever the list order, so the day panel feeds it
// these parts.) Each part keeps its exception's other fields.
export function effectiveExceptions(exceptions) {
  const taken = [];
  const out = [];
  for (const e of exceptions || []) {
    let parts = [[excStart(e), excEnd(e)]];
    for (const [s, en] of taken) {
      parts = parts.flatMap(([a, b]) => {
        if (en <= a || s >= b) return [[a, b]];
        const rest = [];
        if (a < s) rest.push([a, s]);
        if (b > en) rest.push([en, b]);
        return rest;
      });
    }
    for (const [a, b] of parts) if (a < b) out.push({ ...e, start: toExcTime(a), end: toExcTime(b, true) });
    taken.push([excStart(e), excEnd(e)]);
  }
  return out;
}

// ── editor ──

// Other exceptions that overlap [start, end): [{e, index}]
export function overlapping(exceptions, start, end, selfIndex) {
  return (exceptions || [])
    .map((e, index) => ({ e, index }))
    .filter(({ e, index }) => index !== selfIndex && excStart(e) < end && excEnd(e) > start);
}

// The day d (today or later) for which ok(weekday) holds and h:m hasn't passed.
function nextDay(now, ok, h, m = 0) {
  const today = startOfDay(now);
  for (let i = 0; i < 15; i++) {
    const d = today + i * DAY_MS;
    if (ok(weekday(d)) && d + h * HOUR + m * MINUTE > now) return d;
  }
  return today;
}

// Quick starts of the New exception screen (design: Working from home, Day
// out, Away for days, Guests), each on the next day it fits. label and name
// are English keys: translate when shown.
export function quickStarts(now) {
  const at = (d, h, m = 0) => d + h * HOUR + m * MINUTE;
  const workday = nextDay(now, (w) => w < 5, 17);
  const weekendDay = nextDay(now, (w) => w >= 5, 16);
  const thursday = nextDay(now, (w) => w === 3, 10);
  const saturday = nextDay(now, (w) => w === 5, 23, 30);
  return [
    { id: "wfh", label: "Working from home", name: "Working from home", key: "comfort", start: at(workday, 9), end: at(workday, 17) },
    { id: "out", label: "Day out", name: "Out for the day", key: "not_home", start: at(weekendDay, 10), end: at(weekendDay, 16) },
    { id: "away", label: "Away for days", name: "Away for days", key: "anti_freeze", start: at(thursday, 10), end: at(thursday + 3 * DAY_MS, 18) },
    { id: "guests", label: "Guests", name: "Guests", key: "comfort", start: at(saturday, 18), end: at(saturday, 23, 30) },
  ];
}

// The default range of a new exception: 08:00–18:00 on the day (tomorrow
// without one); today it starts at the next quarter hour once 08:00 has passed.
export function defaultRange(day, now) {
  let start = day + 8 * HOUR;
  let end = day + 18 * HOUR;
  if (day === startOfDay(now) && start < now) {
    start = Math.ceil(now / (15 * MINUTE)) * 15 * MINUTE;
    end = Math.max(end, start + HOUR);
  }
  return { start, end };
}
