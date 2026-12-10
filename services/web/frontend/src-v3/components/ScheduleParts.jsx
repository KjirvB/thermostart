// Shared parts of the Schedule screens: day view, week painter, block editor
// and Temperatures. All week changes go through schedule.js (setBlock, paint,
// removeBlock); this file only adds display helpers and block bookkeeping.
import React from "react";
import { t } from "../i18n.js";
import { cap, dayName } from "../format.js";
import { dayBlocks, normalize, program, programAt, removeBlock, setBlock, transitions, WEEK_MINUTES } from "../schedule.js";

export const STEP = 15; // minutes: every time on these screens snaps to it

const DAY_ABBR = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const dayAbbr = (day) => t(DAY_ABBR[day]);

// "Wednesday" or "Wednesday · today"
export function dayTitle(day, today) {
  return cap(day === today ? t("{day} · today", { day: dayName(day) }) : dayName(day));
}

// ?day=0..6 from the route, or the fallback.
export function parseDay(value, fallback) {
  const n = Number(value);
  return value !== undefined && value !== "" && Number.isInteger(n) && n >= 0 && n <= 6 ? n : fallback;
}

// ── temperatures ──

// 160 -> "16", 185 -> "18.5"
export function tempNumber(tenths) {
  const c = Math.round(tenths) / 10;
  return Number.isInteger(c) ? String(c) : c.toFixed(1);
}

// 160 -> "16°", 185 -> "18.5°" (the schedule screens drop a trailing .0)
export function shortTemp(tenths) {
  if (tenths === null || tenths === undefined || Number.isNaN(tenths)) return "—";
  return `${tempNumber(tenths)}°`;
}

export const programName = (key) => t(program(key).name);
export const programTemp = (model, key) => (model.predefined_temperatures || {})[key];

// "Home 18.5°"
export function programLabel(model, key) {
  return `${programName(key)} ${shortTemp(programTemp(model, key))}`;
}

// Spoken program and temperature: "Home 18.5 degrees"
export function programSpoken(model, key) {
  const tenths = programTemp(model, key);
  if (tenths === null || tenths === undefined) return programName(key);
  return t("{name} {temp} degrees", { name: programName(key), temp: tempNumber(tenths) });
}

// ── times ──

// 405 -> "06:45"; 1440 -> "24:00"; 1845 -> "06:45" (next day)
export function clock(minutes) {
  const m = minutes === 1440 ? 1440 : ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

// One 15-minute step earlier (dir -1) or later (dir 1); a time off the grid
// first snaps to it.
export function stepTime(minutes, dir) {
  const off = ((minutes % STEP) + STEP) % STEP;
  if (off) return dir < 0 ? minutes - off : minutes - off + STEP;
  return minutes + dir * STEP;
}

// ── blocks ──

// Week minute (it may run past the end of the week) of the first moment after
// wm where the program changes, or null when the whole week runs one program.
export function nextChangeAfter(week, wm) {
  const list = transitions(week);
  if (!list.length) return null;
  const current = programAt(week, wm);
  const later = [
    ...list.filter((x) => x.at > wm),
    ...list.filter((x) => x.at <= wm).map((x) => ({ ...x, at: x.at + WEEK_MINUTES })),
  ];
  for (const x of later) {
    if (programAt(week, x.at % WEEK_MINUTES) !== current) return x.at;
  }
  return null;
}

// dayBlocks() with, per block:
// - editEnd: the end the block editor works with. For the last block of the
//   day that runs on past midnight it is the next change on the next day
//   (minutes past 1440), so the editor shows "20:30 → 06:45 Thursday";
//   capped at 24:00 when the block runs on for more than a day.
// - until: for that last block, {day, minute} of the change it runs on to.
export function daySpans(week, day) {
  const blocks = dayBlocks(week, day);
  const lastIndex = blocks.length - 1;
  const at = nextChangeAfter(week, day * 1440 + 1439);
  return blocks.map((b, i) => {
    if (i < lastIndex || at === null) return { ...b, editEnd: b.end, until: null };
    const rel = at - day * 1440; // minutes from this day's 00:00
    if (rel <= 1440) return { ...b, editEnd: 1440, until: null };
    return {
      ...b,
      editEnd: rel - b.start < 1440 ? rel : 1440,
      until: { day: Math.floor(at / 1440) % 7, minute: at % 1440 },
    };
  });
}

// Blocks with the change between blocks[index] and blocks[index + 1] shown
// at another minute (while it is being dragged).
export function withChangeAt(blocks, index, minute) {
  return blocks.map((b, i) => {
    if (i === index) return { ...b, end: minute, editEnd: minute };
    if (i === index + 1) return { ...b, start: minute };
    return b;
  });
}

// How far the change after blocks[index] may move: both blocks keep at least
// 15 minutes. lo > hi means it can't move.
export function changeLimits(blocks, index) {
  return { lo: blocks[index].start + STEP, hi: blocks[index + 1].end - STEP };
}

// Move the change after blocks[index] (blocks from daySpans) to minute: the
// block on the side it moves into grows.
export function moveChange(week, day, blocks, index, minute) {
  const before = blocks[index];
  const after = blocks[index + 1];
  const at = before.end;
  if (minute < at) return setBlock(week, day, minute, at, after.key);
  if (minute > at) return setBlock(week, day, at, minute, before.key);
  return week;
}

// Does the day have the same block (program, start and end as daySpans gives them)?
export function hasBlock(week, day, block) {
  return daySpans(week, day).some((b) => b.start === block.start && b.editEnd === block.end && b.key === block.key);
}

// The block editor's change, for each of days in turn. orig: the block being
// edited ({start, end, key}, end past 1440 on the next day) or null for a new
// one; it is removed first on its own day and on every chosen day that has the
// same block (its time goes to the program before it, so shortening a block
// frees the rest). block: the new {start, end, key}, or null to only remove.
export function applyBlock(week, { day, days, orig, block }) {
  let next = week;
  for (const d of days) {
    if (orig && (d === day || hasBlock(week, d, orig))) next = removeBlock(next, d, orig.start, orig.end);
    if (block) next = setBlock(next, d, block.start, block.end, block.key);
  }
  return next;
}

// Same program at the same times, however the server lists the transitions.
export function sameWeek(a, b) {
  const sig = (w) => JSON.stringify(normalize(transitions(w)).map((x) => [x.at, x.key]));
  return sig(a || []) === sig(b || []);
}

// Link to the block editor for a block from daySpans.
export function blockHref(day, block, from) {
  return `#/schedule/block?day=${day}&start=${block.start}&end=${block.editEnd}${from ? `&from=${from}` : ""}`;
}

// ── bits ──

// The up/down arrows on a draggable time.
export function MoveArrows() {
  return (
    <svg
      width="10"
      height="14"
      viewBox="0 0 10 14"
      fill="none"
      style={{ stroke: "var(--ss5E6472, #5E6472)", flexShrink: 0 }}
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M1 5l4-4 4 4M1 9l4 4 4-4" />
    </svg>
  );
}
