// The Christmas look on Home: bulbs around the dial, snow, and a garden whose
// snowman melts as the target goes up.
import React from "react";
import { t } from "../lib/i18n.js";

// "3 nights to Christmas", or null outside 1–26 December.
export function countdown(now) {
  const d = new Date(now);
  if (d.getUTCMonth() !== 11) return null;
  const nights = 25 - d.getUTCDate();
  if (nights > 1) return t("{n} nights to Christmas", { n: nights });
  if (nights === 1) return t("1 night to Christmas");
  return nights >= -1 ? t("Merry Christmas") : null;
}

const COLORS = ["#F2545B", "#F2C14E", "#7CC6FE", "#9BE08A"];

export function Bulbs({ start, sweep }) {
  const at = (r, a) => [240 + r * Math.cos(a), 240 + r * Math.sin(a)];
  const wire = `M${at(224, start).join(" ")}A224 224 0 1 1 ${at(224, start + sweep).join(" ")}`;
  return (
    <g aria-hidden="true">
      <path d={wire} fill="none" stroke="var(--line-2)" strokeWidth="1.5" />
      {Array.from({ length: 29 }, (_, i) => {
        const [x, y] = at(i % 2 ? 229 : 224, start + (i / 28) * sweep);
        return <circle key={i} className={i % 2 ? undefined : `bulb${i % 4 ? " late" : ""}`} cx={x} cy={y} r="5" fill={COLORS[i % 4]} />;
      })}
    </g>
  );
}

const FLAKES = Array.from({ length: 46 }, (_, i) => `M${((i * 83) % 386) + 2} ${((i * 137) % 560) + 4}h0`).join("");

export const Snow = () => (
  <svg className="snow" viewBox="0 0 390 580" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
    <path d={FLAKES} stroke="#fff" strokeOpacity="0.4" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

const pine = (x, h) =>
  `M${x} ${92 - h}l${h * 0.3} ${h * 0.45}h-${h * 0.13}l${h * 0.22} ${h * 0.42}h-${h * 0.78}l${h * 0.22} -${h * 0.42}h-${h * 0.13}z`;

export function Garden({ target }) {
  const melt = Math.max(0, Math.min(1, (target - 195) / 60));
  return (
    <svg
      viewBox="0 0 354 110"
      role="img"
      aria-label={t("Snowy garden with a snowman that melts as the target goes up")}
      style={{ display: "block", width: "100%", height: 110, marginTop: 8 }}
    >
      <path d={pine(30, 62) + pine(66, 44) + pine(318, 70) + pine(284, 48)} fill="#1F6B4B" />
      <path d="M130 92V56l32-24 32 24v36z" fill="#7A3B2E" />
      <path d="M122 60l40-31 40 31" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M142 62h14v14h-14zM168 62h14v14h-14z" fill="#FFD479" />
      <path d="M156 92V80h12v12z" fill="#4A2119" />
      <path d="M0 94c60-12 110-4 170-4s120-10 184 2v18H0z" fill="#F4F8F6" />
      <g transform={`translate(236 94) scale(${(1 + melt * 0.35).toFixed(2)} ${(1 - melt * 0.55).toFixed(2)})`}>
        <circle cx="0" cy="-13" r="14" fill="#fff" />
        <circle cx="0" cy="-34" r="10" fill="#fff" />
        <path d="M-9 -43h18M-6 -43v-10h12v10z" fill="#23302B" stroke="#23302B" strokeWidth="2.5" />
        <path d="M1 -34l11 2-11 2z" fill="#F08A3C" />
        <path d="M-4 -37h0M4 -37h0M0 -18h0M0 -11h0" stroke="#23302B" strokeWidth="2.8" strokeLinecap="round" />
      </g>
    </svg>
  );
}
