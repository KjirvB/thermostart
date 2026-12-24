// The block editor, over the schedule. The link says which block (?start=&end=,
// minutes from the day's 00:00; past 1440 is the next day) or ?new=1.
import React, { useState } from "react";
import { applyBlock, clock, sameWeek, STEP, stepTime } from "../lib/blocks.js";
import { cap, dayName, duration } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { dayBlocks, minuteOfDay, programAt } from "../lib/schedule.js";
import { useStore } from "../store.jsx";
import { Icon, ProgramPick, Segmented, Sheet } from "./ui.jsx";

const LONGEST = 1440 - STEP;

// The block from the link; null for a new one or a link that makes no sense.
function fromLink(query, week, day) {
  const start = Number(query.start);
  const end = Number(query.end);
  if (query.new === "1" || !Number.isInteger(start) || !Number.isInteger(end)) return null;
  if (start < 0 || start >= 1440 || end <= start || end - start > 1440) return null;
  return {
    start,
    end,
    key: programAt(week, day * 1440 + start),
    // It began the day before, so there is nothing to remove here.
    carried: start === 0 && dayBlocks(week, day)[0].carried,
  };
}

// A new block: the next whole hour that is still Base, or just the next hour.
function freeHour(week, day, minute) {
  const first = Math.min(23, Math.floor(minute / 60) + 1);
  const blocks = dayBlocks(week, day);
  for (let h = first; h <= 23; h++) {
    if (blocks.every((b) => b.end <= h * 60 || b.start >= h * 60 + 60 || b.key === "pause")) return h * 60;
  }
  return first * 60;
}

export default function BlockEdit({ day, query, week, onClose }) {
  const { actions, now } = useStore();
  const [orig] = useState(() => fromLink(query, week, day));
  const [form, setForm] = useState(() => {
    if (orig) return { key: orig.key, start: orig.start, end: orig.end };
    const start = freeHour(week, day, minuteOfDay(now));
    return { key: "home", start, end: start + 60 };
  });
  const [apply, setApply] = useState("day");

  const weekend = day >= 5;
  const days = { day: [day], group: weekend ? [5, 6] : [0, 1, 2, 3, 4], all: [0, 1, 2, 3, 4, 5, 6] }[apply];
  const { start, end } = form;

  const save = (block) => {
    const next = applyBlock(week, { day, days, orig, block });
    if (!sameWeek(next, week)) actions.saveWeek(next);
    onClose();
  };

  // Moving the start past the end would turn it around, so it stops 15 minutes
  // before; a block is always shorter than a day.
  const times = [
    {
      label: t("Starts"),
      value: start,
      day,
      earlier: Math.max(0, stepTime(start, -1), end - LONGEST),
      later: Math.min(LONGEST, stepTime(start, 1), end - STEP),
      set: (v) => setForm({ ...form, start: v }),
    },
    {
      label: t("Ends"),
      value: end,
      day: end > 1440 ? (day + 1) % 7 : day,
      earlier: Math.max(start + STEP, stepTime(end, -1)),
      later: Math.min(start + LONGEST, stepTime(end, 1)),
      set: (v) => setForm({ ...form, end: v }),
    },
  ];
  const title = orig ? t("Edit block") : t("New block");

  return (
    <Sheet label={title} onClose={onClose}>
      <div className="row between">
        <div>
          <p className="lab">{cap(dayName(day))}</p>
          <h1 className="d" style={{ marginTop: 2, fontSize: 26 }}>
            {title}
          </h1>
        </div>
        <button type="button" className="round close" aria-label={t("Close")} onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <ProgramPick value={form.key} onChange={(key) => setForm({ ...form, key })} />
      <div className="timebox">
        {times.map((x) => (
          <div key={x.label} className="timerow" role="group" aria-label={x.label}>
            <div className="what">
              <p className="lab" style={{ letterSpacing: "0.06em" }}>
                {x.label}
              </p>
              <p style={{ marginTop: 3, fontSize: 13, color: "var(--ink-1)" }}>{cap(dayName(x.day))}</p>
            </div>
            <button
              type="button"
              className="round"
              aria-label={t("{label} 15 minutes earlier", { label: x.label })}
              disabled={x.earlier >= x.value}
              onClick={() => x.set(x.earlier)}
            >
              −
            </button>
            <p className="d clock" aria-live="polite">
              {clock(x.value)}
            </p>
            <button
              type="button"
              className="round"
              aria-label={t("{label} 15 minutes later", { label: x.label })}
              disabled={x.later <= x.value}
              onClick={() => x.set(x.later)}
            >
              +
            </button>
          </div>
        ))}
      </div>
      <p className="m" role="status" style={{ fontSize: 12, color: "var(--ink-2)" }}>
        {t("Lasts {time}", { time: duration(end - start) })}
      </p>
      <Segmented
        label={t("Apply to")}
        value={apply}
        onChange={setApply}
        options={[
          { value: "day", label: t("This day") },
          { value: "group", label: weekend ? t("Weekend") : t("Weekdays") },
          { value: "all", label: t("Every day") },
        ]}
      />
      <div className="row" style={{ gap: 10, marginTop: 4 }}>
        {orig && !orig.carried ? (
          <button type="button" className="btn big danger" onClick={() => save(null)}>
            {t("Remove")}
          </button>
        ) : null}
        <button type="button" className="btn big primary grow" onClick={() => save(form)}>
          {t("Save")}
        </button>
      </div>
    </Sheet>
  );
}
