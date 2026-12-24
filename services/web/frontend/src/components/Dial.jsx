// The dial: drag the ring, or use the arrow keys when it has the focus.
// Temperatures are in tenths; the ring goes from 10° to 30° in half degrees.
import React, { useEffect, useRef } from "react";
import { t } from "../lib/i18n.js";
import { deg } from "../lib/format.js";
import { Bulbs } from "./Christmas.jsx";

const TAU = Math.PI * 2;
export const MIN = 100;
export const MAX = 300;
const START = Math.PI * 0.75;
const SWEEP = Math.PI * 1.5;
const C = 240; // centre of the 480 x 480 drawing
const R = 200;
const HIT_IN = 168;
const HIT_OUT = 232;

const clamp = (v) => Math.min(MAX, Math.max(MIN, v));
const angleOf = (tenths) => START + ((clamp(tenths) - MIN) / (MAX - MIN)) * SWEEP;
const at = (r, a) => [C + r * Math.cos(a), C + r * Math.sin(a)];
const point = (r, a) => at(r, a).map((v) => v.toFixed(2)).join(" ");
const arc = (a0, a1) => `M${point(R, a0)}A${R} ${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${point(R, a1)}`;
const circle = (r) => `M${C - r} ${C}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;

let SMALL = "";
let BIG = "";
const NUMBERS = [];
for (let c = MIN; c <= MAX; c += 10) {
  const big = c % 50 === 0;
  const line = `M${point(178, angleOf(c))}L${point(big ? 166 : 173, angleOf(c))}`;
  if (big) {
    BIG += line;
    NUMBERS.push([c / 10, ...at(150, angleOf(c))]);
  } else SMALL += line;
}

// target: what the ring shows; onTurn while dragging, onDrop when let go,
// onNudge for a key press.
export default function Dial({ target, room, paused, christmas, onTurn, onDrop, onCancel, onNudge }) {
  const svg = useRef(null);
  const ring = useRef(null);
  const drag = useRef(null); // the value under the finger while dragging

  // Chromium ignores touch-action on parts of an SVG and would scroll the page
  // instead. A non-passive touchstart on the ring stops that; a touch in the
  // middle still scrolls.
  useEffect(() => {
    const el = ring.current;
    const stop = (e) => e.preventDefault();
    el.addEventListener("touchstart", stop, { passive: false });
    return () => el.removeEventListener("touchstart", stop);
  }, []);

  const read = (e) => {
    const box = svg.current.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * 2 * C - C;
    const y = ((e.clientY - box.top) / box.height) * 2 * C - C;
    let turn = Math.atan2(y, x) - START;
    while (turn < 0) turn += TAU;
    // In the gap at the bottom: the nearest end.
    if (turn > SWEEP) turn = turn - SWEEP < TAU - turn ? SWEEP : 0;
    return clamp(Math.round((MIN + (turn / SWEEP) * (MAX - MIN)) / 5) * 5);
  };
  const down = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = read(e);
    onTurn(drag.current);
  };
  const move = (e) => {
    if (drag.current === null) return;
    drag.current = read(e);
    onTurn(drag.current);
  };
  const up = () => {
    if (drag.current === null) return;
    drag.current = null;
    onDrop();
  };
  const cancel = () => {
    drag.current = null;
    onCancel();
  };
  const key = (e) => {
    const step = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5 }[e.key];
    if (!step) return;
    e.preventDefault();
    onNudge(clamp(target + step));
  };

  const [hx, hy] = at(R, angleOf(target));
  const knob = paused ? "var(--ink-3)" : "var(--ember)";
  return (
    <div className="dial">
      <svg
        ref={svg}
        viewBox={`0 0 ${2 * C} ${2 * C}`}
        tabIndex={0}
        role="slider"
        aria-label={t("Target temperature")}
        aria-valuemin={MIN / 10}
        aria-valuemax={MAX / 10}
        aria-valuenow={target / 10}
        aria-valuetext={t("{temp} degrees", { temp: (target / 10).toFixed(1) })}
        onKeyDown={key}
      >
        <defs>
          <linearGradient id="ring" gradientUnits="userSpaceOnUse" x1={C - R} y1={C} x2={C + R} y2={C}>
            <stop offset="0%" stopColor="var(--cool)" stopOpacity="0.5" />
            <stop offset="100%" stopColor="var(--ember)" />
          </linearGradient>
        </defs>
        {christmas ? <Bulbs start={START} sweep={SWEEP} /> : null}
        <g fill="none" strokeWidth="22" strokeLinecap="round">
          <path d={arc(START, START + SWEEP)} stroke="var(--bg-2)" />
          <path d={arc(START, angleOf(target))} stroke={paused ? "var(--line-2)" : "url(#ring)"} />
        </g>
        <path d={SMALL} stroke="var(--line-2)" />
        <path d={BIG} stroke="var(--ink-2)" strokeWidth="1.5" />
        <g fontFamily="var(--font-mono)" fontSize="14" fill="var(--ink-3)" textAnchor="middle" dominantBaseline="central">
          {NUMBERS.map(([n, x, y]) => (
            <text key={n} x={x} y={y}>
              {n}
            </text>
          ))}
        </g>
        {room ? (
          <circle cx={at(R, angleOf(room))[0]} cy={at(R, angleOf(room))[1]} r="5" fill="var(--bg-0)" stroke="var(--ink-1)" strokeWidth="2" />
        ) : null}
        <circle className="focus" cx={hx} cy={hy} r="23" fill="none" stroke="var(--ember-text)" strokeWidth="2" />
        <circle cx={hx} cy={hy} r="17" fill="var(--bg-0)" stroke={knob} strokeWidth="3" />
        <circle cx={hx} cy={hy} r="5" fill={knob} />
        {/* What can be grabbed: the ring, not the middle. */}
        <path
          ref={ring}
          d={circle(HIT_IN) + circle(HIT_OUT)}
          fillRule="evenodd"
          fillOpacity="0"
          style={{ pointerEvents: "fill", touchAction: "none", cursor: "grab" }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={cancel}
        />
      </svg>
      <div className="dial-mid" aria-hidden="true">
        <p className="led" style={paused ? { color: "var(--ink-2)" } : undefined}>
          {Math.floor(target / 10)}
          <span className="frac">.{target % 10}</span>
          <span className="deg">°</span>
        </p>
        <p className="lab">
          <span style={{ color: "var(--ink-1)", fontWeight: 500 }}>{paused ? t("Pause") : t("Target")}</span> · {t("Room")} {deg(room)}
        </p>
      </div>
    </div>
  );
}
