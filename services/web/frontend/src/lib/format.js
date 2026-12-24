// Display formats. Times are "fake UTC" ms in the thermostat's own clock
// (see schedule.js), so read them with getUTC*().
import { t } from "./i18n.js";

export const pad = (n) => String(n).padStart(2, "0");

// Upper-case the first letter, for headings that start with a day name
// (Dutch writes "zaterdag" in lower case mid-sentence).
export const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// 185 -> "18.5°"
export function deg(tenths, digits = 1) {
  if (tenths === null || tenths === undefined || Number.isNaN(tenths)) return "—";
  return `${(tenths / 10).toFixed(digits)}°`;
}

// 18.5 -> "18.5°"
export function degC(celsius, digits = 1) {
  if (celsius === null || celsius === undefined || Number.isNaN(celsius)) return "—";
  return `${Number(celsius).toFixed(digits)}°`;
}

export function hhmm(ms) {
  const d = new Date(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// 405 -> "06:45"; 1440 -> "24:00"
export function minutesToHhmm(minutes) {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const DAY_SHORT = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
// Short day names for dates ("Wed 9 Dec"): a key of their own, because cutting
// the full name doesn't work in every language ("woensdag" -> "wo", not "woe").
export const DAY_ABBR = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// day: 0 = Monday
export const dayName = (day) => t(DAY_NAMES[day]);
export const dayShort = (day) => t(DAY_SHORT[day]);
export const dayAbbr = (day) => t(DAY_ABBR[day]);

// "Wed 9 Dec"
export function shortDate(ms) {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7;
  return `${dayAbbr(day)} ${d.getUTCDate()} ${t(MONTHS_SHORT[d.getUTCMonth()])}`;
}

// "9 December 2026"
export function longDate(ms) {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${t(MONTHS[d.getUTCMonth()])} ${d.getUTCFullYear()}`;
}

// "Today", "Tomorrow", "Yesterday" or "Wed 9 Dec"
export function relativeDay(ms, nowMs) {
  const day = Math.floor(ms / 86400000);
  const today = Math.floor(nowMs / 86400000);
  if (day === today) return t("Today");
  if (day === today + 1) return t("Tomorrow");
  if (day === today - 1) return t("Yesterday");
  return shortDate(ms);
}

// 52 -> "52 min"; 190 -> "3 h 10 min"
export function duration(minutes) {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return t("{n} min", { n: m });
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? t("{h} h {m} min", { h, m: rest }) : t("{h} h", { h });
}
