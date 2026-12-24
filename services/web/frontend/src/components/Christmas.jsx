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

// Three layers of tiles, far to near. Each falls exactly one tile height and
// starts over, which looks the same as going on: no visible restart. The sizes
// differ, so the layers never line up into a pattern.
const LAYERS = [
  { width: 230, height: 240, flakes: 4, size: 2, seconds: 24, opacity: 0.3 },
  { width: 310, height: 310, flakes: 6, size: 3, seconds: 21, opacity: 0.4 },
  { width: 370, height: 380, flakes: 7, size: 4, seconds: 17, opacity: 0.45 },
].map((layer, n) => {
  // Spread out, and clear of the edges: a flake over an edge would be cut off.
  const spot = (i, step, length) => 4 + ((((i + 1) * step + n * 0.29) % 1) * (length - 8));
  const flakes = Array.from({ length: layer.flakes }, (_, i) => `M${spot(i, 0.618, layer.width).toFixed(1)} ${spot(i, 0.755, layer.height).toFixed(1)}h0`);
  return { ...layer, id: `snow${n}`, path: flakes.join("") };
});

export const Snow = () => (
  <div className="snow" aria-hidden="true">
    {LAYERS.map((l) => (
      <svg key={l.id} style={{ "--tile": `${l.height}px`, animationDuration: `${l.seconds}s` }}>
        <pattern id={l.id} width={l.width} height={l.height} patternUnits="userSpaceOnUse">
          <path d={l.path} stroke="#fff" strokeOpacity={l.opacity} strokeWidth={l.size} strokeLinecap="round" />
        </pattern>
        <rect width="100%" height="100%" fill={`url(#${l.id})`} />
      </svg>
    ))}
  </div>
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
