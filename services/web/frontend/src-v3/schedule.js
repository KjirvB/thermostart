// Schedule logic shared by Home, Schedule, Week, Agenda and the editors.
//
// Time model: everything is in the thermostat's own wall-clock time (its
// location's time zone), represented as "fake UTC" milliseconds: Date.UTC() of
// the local date and time. Read parts back with getUTC*(). This avoids the
// browser's own time zone entirely.
//
// Server data (see services/web/thermostart/models.py):
// - standard_week: [{start: [day 0=Mon..6, hour, minute], temperature: key}],
//   transitions in any order. The program at a moment is the one of the latest
//   transition at or before it, wrapping to the last one of the week.
// - exceptions: [{start: [Y, M0, D, h, m], end: [...], temperature: key,
//   description?}]; M0 is 0-based, end hour 24 means next midnight.
// - predefined_temperatures: key -> tenths. dhw_programs: key -> 0/1.

export const WEEK_MINUTES = 7 * 1440;
export const DAY_MS = 86400000;

// Display order, names and colours of the programs (design: Programs screen).
export const PROGRAMS = [
  { key: "home", name: "Home", note: "Daytime", color: "#FF9A5C", bg: "var(--bFFE1CC, #FFE1CC)" },
  { key: "pause", name: "Base", note: "When nothing is planned", color: "#9C8CF0", bg: "var(--bE3DEFC, #E3DEFC)" },
  { key: "comfort", name: "Comfort", note: "Extra cosy", color: "#F2C230", bg: "var(--bFFF0B8, #FFF0B8)" },
  { key: "not_home", name: "Not home", note: "Out for a while", color: "#3FB8A8", bg: "var(--bCDEFEA, #CDEFEA)" },
  { key: "anti_freeze", name: "Frost", note: "Away for long", color: "#7FA9F5", bg: "var(--bDCE8FD, #DCE8FD)" },
];
const BY_KEY = Object.fromEntries(PROGRAMS.map((p) => [p.key, p]));

export function program(key) {
  return BY_KEY[key] || { key, name: key, note: "", color: "#9CA3AF", bg: "var(--bECEEF3, #ECEEF3)" };
}

// Source values reported by the thermostat (ts/utils.py Source).
export const SOURCE = { CRASH: 0, MANUAL: 1, SERVER: 2, WEEK: 3, EXCEPTION: 4, PAUSE: 5 };

// ── clock ──

// "Fake UTC" ms of the current wall-clock time in the given IANA zone.
export function localNow(timeZone, now = new Date()) {
  if (!timeZone) {
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds());
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(now);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
}

// Fake-UTC ms of a real epoch (seconds) in the zone: for server timestamps.
export function localFromEpoch(seconds, timeZone) {
  return localNow(timeZone, new Date(seconds * 1000));
}

export const weekday = (ms) => (new Date(ms).getUTCDay() + 6) % 7; // 0 = Monday
export const minuteOfDay = (ms) => new Date(ms).getUTCHours() * 60 + new Date(ms).getUTCMinutes();
export const weekMinute = (ms) => weekday(ms) * 1440 + minuteOfDay(ms);
export const startOfDay = (ms) => Math.floor(ms / DAY_MS) * DAY_MS;

// ── week ──

export function transitions(week) {
  return (week || [])
    .map((b, index) => ({ at: b.start[0] * 1440 + b.start[1] * 60 + b.start[2], key: b.temperature, index }))
    .sort((a, b) => a.at - b.at || a.index - b.index);
}

// Program of the week schedule at a week minute (0..10079).
export function programAt(week, wm) {
  const t = transitions(week);
  if (!t.length) return "pause";
  let current = t[t.length - 1].key;
  for (const x of t) {
    if (x.at <= wm) current = x.key;
    else break;
  }
  return current;
}

// Blocks covering one day (0 = Monday) from 00:00 to 24:00:
// [{start, end, key, carried}] in minutes of the day. The first block is
// "carried" when it began on an earlier day (no transition at 00:00).
export function dayBlocks(week, day) {
  const t = transitions(week).filter((x) => Math.floor(x.at / 1440) === day);
  const blocks = [];
  let start = 0;
  let key = programAt(week, day * 1440);
  let carried = !t.some((x) => x.at === day * 1440);
  for (const x of t) {
    const m = x.at - day * 1440;
    if (m === 0) {
      key = x.key;
      continue;
    }
    if (x.key === key) continue;
    blocks.push({ start, end: m, key, carried: carried && start === 0 });
    start = m;
    key = x.key;
    carried = false;
  }
  blocks.push({ start, end: 1440, key, carried: carried && start === 0 });
  return blocks;
}

// Where the program that runs at the start of a day began (for "from 20:30
// yesterday"): {day, minute} of the transition, or null.
export function carriedFrom(week, day) {
  const t = transitions(week);
  if (!t.length) return null;
  const at = day * 1440;
  let found = null;
  for (const x of t) if (x.at < at) found = x;
  if (!found) found = t[t.length - 1];
  return { day: Math.floor(found.at / 1440), minute: found.at % 1440, key: found.key };
}

// Next week transition after a week minute that changes the program:
// {minutes: minutes from wm, key}, or null for a single-program week.
export function nextWeekChange(week, wm) {
  const t = transitions(week);
  if (!t.length) return null;
  const current = programAt(week, wm);
  for (let offset = 1; offset <= WEEK_MINUTES; offset++) {
    const at = (wm + offset) % WEEK_MINUTES;
    const x = t.find((y) => y.at === at);
    if (x && x.key !== current) return { minutes: offset, key: x.key };
  }
  return null;
}

// Paint a program over [startWm, endWm) of the week timeline (end may wrap
// past the end of the week). Returns a new standard_week. What ran at endWm
// before keeps running from endWm. Redundant transitions are dropped.
export function paint(week, startWm, endWm, key) {
  const len = ((endWm - startWm) % WEEK_MINUTES + WEEK_MINUTES) % WEEK_MINUTES || WEEK_MINUTES;
  const end = (startWm + len) % WEEK_MINUTES;
  const after = programAt(week, end);
  const inside = (at) => ((at - startWm + WEEK_MINUTES) % WEEK_MINUTES) < len;
  let t = transitions(week).filter((x) => !inside(x.at) && x.at !== end);
  t.push({ at: startWm % WEEK_MINUTES, key });
  if (len < WEEK_MINUTES) t.push({ at: end, key: after });
  return fromTransitions(normalize(t));
}

// Drop transitions that don't change the program (keeps at least one).
export function normalize(t) {
  const sorted = [...t].sort((a, b) => a.at - b.at);
  if (sorted.length <= 1) return sorted;
  const out = [];
  let prev = sorted[sorted.length - 1].key; // wraps around the week
  for (const x of sorted) {
    if (x.key !== prev) out.push(x);
    prev = x.key;
  }
  return out.length ? out : [sorted[0]];
}

export function fromTransitions(t) {
  return t.map((x) => ({
    start: [Math.floor(x.at / 1440), Math.floor((x.at % 1440) / 60), x.at % 60],
    temperature: x.key,
  }));
}

// Replace one day's blocks: blocks [{start, end, key}] in minutes of that day,
// sorted, covering the parts of the day to change. Uses paint per block.
export function setBlock(week, day, startMin, endMin, key) {
  const startWm = day * 1440 + startMin;
  return paint(week, startWm, startWm + (endMin - startMin), key);
}

// Remove a block: it takes the program that ran before it.
export function removeBlock(week, day, startMin, endMin) {
  const before = programAt(week, (day * 1440 + startMin - 1 + WEEK_MINUTES) % WEEK_MINUTES);
  return setBlock(week, day, startMin, endMin, before);
}

// Copy one day's blocks to other days.
export function copyDay(week, fromDay, toDays) {
  let next = week;
  const blocks = dayBlocks(week, fromDay);
  for (const day of toDays) {
    if (day === fromDay) continue;
    for (const b of blocks) next = setBlock(next, day, b.start, b.end, b.key);
  }
  return next;
}

// ── exceptions ──

export const excStart = (e) => Date.UTC(e.start[0], e.start[1], e.start[2], e.start[3], e.start[4]);
export const excEnd = (e) => Date.UTC(e.end[0], e.end[1], e.end[2], e.end[3], e.end[4]);

export function toExcTime(ms, isEnd = false) {
  const d = new Date(ms);
  if (isEnd && d.getUTCHours() === 0 && d.getUTCMinutes() === 0) {
    const prev = new Date(ms - DAY_MS);
    return [prev.getUTCFullYear(), prev.getUTCMonth(), prev.getUTCDate(), 24, 0];
  }
  return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()];
}

export function makeException(startMs, endMs, key, description) {
  const e = { start: toExcTime(startMs), end: toExcTime(endMs, true), temperature: key };
  if (description) e.description = description;
  return e;
}

// The exception running now (the first in list order, as the server does).
export function activeException(exceptions, now) {
  return (exceptions || []).find((e) => excStart(e) <= now && now < excEnd(e)) || null;
}

export function splitExceptions(exceptions, now) {
  const list = (exceptions || []).map((e, index) => ({ e, index, start: excStart(e), end: excEnd(e) }));
  return {
    now: list.filter((x) => x.start <= now && now < x.end).sort((a, b) => a.start - b.start),
    upcoming: list.filter((x) => x.start > now).sort((a, b) => a.start - b.start),
    past: list.filter((x) => x.end <= now).sort((a, b) => b.end - a.end),
  };
}

// Program at a moment, exceptions first.
export function scheduledAt(model, ms) {
  const exc = activeException(model.exceptions, ms);
  if (exc) return { key: exc.temperature, exception: exc };
  return { key: programAt(model.standard_week, weekMinute(ms)), exception: null };
}

// The next moment the scheduled program changes after ms, exceptions included:
// {at, key, exception} or null. Checks minute by minute up to 8 days ahead,
// jumping straight to the candidate moments.
export function nextChange(model, ms) {
  const current = scheduledAt(model, ms).key;
  const candidates = new Set();
  const day0 = startOfDay(ms);
  for (let d = 0; d <= 8; d++) {
    for (const x of transitions(model.standard_week)) {
      if (Math.floor(x.at / 1440) === weekday(day0 + d * DAY_MS)) {
        candidates.add(day0 + d * DAY_MS + (x.at % 1440) * 60000);
      }
    }
  }
  for (const e of model.exceptions || []) {
    candidates.add(excStart(e));
    candidates.add(excEnd(e));
  }
  const sorted = [...candidates].filter((c) => c > ms).sort((a, b) => a - b);
  for (const c of sorted) {
    const s = scheduledAt(model, c);
    if (s.key !== current) return { at: c, ...s };
  }
  return null;
}

// Rows for a day (the day containing ms): week blocks with exceptions laid
// over them. [{start, end (fake-UTC ms), key, kind: "week"|"exception",
// carried, exception}]
export function dayRows(model, ms) {
  const day0 = startOfDay(ms);
  const day1 = day0 + DAY_MS;
  const rows = [];
  for (const b of dayBlocks(model.standard_week, weekday(day0))) {
    rows.push({ start: day0 + b.start * 60000, end: day0 + b.end * 60000, key: b.key, kind: "week", carried: b.carried, exception: null });
  }
  // Laid over in reverse list order, so where exceptions overlap the first in
  // the list wins, as on the server (activeException).
  const excs = (model.exceptions || [])
    .map((e, index) => ({ e, index, s: Math.max(excStart(e), day0), t: Math.min(excEnd(e), day1) }))
    .filter((x) => x.s < x.t)
    .sort((a, b) => b.index - a.index);
  let result = rows;
  for (const x of excs) {
    const next = [];
    for (const r of result) {
      if (r.end <= x.s || r.start >= x.t) {
        next.push(r);
        continue;
      }
      if (r.start < x.s) next.push({ ...r, end: x.s });
      if (r.end > x.t) next.push({ ...r, start: x.t, carried: false });
    }
    next.push({ start: x.s, end: x.t, key: x.e.temperature, kind: "exception", carried: false, exception: x.e });
    result = next.sort((a, b) => a.start - b.start);
  }
  return result;
}

// ── capabilities ──

// Hot water per program needs OpenTherm working and firmware 20140825 or
// newer, or hardware 3 (the v2 rule).
export function hasHotWaterControl(model) {
  const mode = model.live?.boiler_mode;
  return (mode === "opentherm" && (model.fw || 0) >= 20140825) || model.hw === 3;
}
