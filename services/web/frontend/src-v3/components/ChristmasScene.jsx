// The Christmas easter egg on Home (design: Main.dc.html, theme "christmas"):
// a snowy night with the house, a tree, a sleigh and a snowman who melts as
// the target rises. Tapping the scene shakes the snow. The animations
// (.bulb, .sleigh, .flake) and their reduced-motion fallback are in theme.css.
import React, { useMemo } from "react";
import { t } from "../../src/lib/i18n.js";
import { HOUSE_PATH, fillRect } from "./House.jsx";

// How far the snowman has melted (0..1) at a target in °C.
export function meltAt(target) {
  return Math.max(0, Math.min(1, (target - 18) / 4));
}

const SKY_STARS = [
  { cx: 120, cy: 22, r: 1.4 },
  { cx: 168, cy: 40, r: 1.1, delay: ".5s" },
  { cx: 214, cy: 18, r: 1.6, delay: "1.1s" },
  { cx: 236, cy: 76, r: 1.2, delay: ".3s" },
  { cx: 96, cy: 58, r: 1.2, delay: ".8s" },
  { cx: 300, cy: 96, r: 1.4, delay: "1.4s" },
  { cx: 146, cy: 84, r: 1, delay: ".2s" },
  { cx: 20, cy: 104, r: 1.3, delay: ".9s" },
];

const TREE_BULBS = [
  { cx: 42, cy: 142, fill: "#E5484D" },
  { cx: 58, cy: 150, fill: "#F2C14E", delay: ".4s" },
  { cx: 34, cy: 172, fill: "#6CB4FF", delay: ".8s" },
  { cx: 62, cy: 176, fill: "#E5484D", delay: "1.2s" },
  { cx: 48, cy: 192, fill: "#F2C14E", delay: ".6s" },
  { cx: 26, cy: 196, fill: "#6CB4FF", delay: "1s" },
  { cx: 72, cy: 196, fill: "#E5484D", delay: ".2s" },
];

const HOUSE_BULBS = [
  { cx: 46, cy: 106, fill: "#E5484D" },
  { cx: 78, cy: 110, fill: "#F2C14E", delay: ".3s" },
  { cx: 104, cy: 105, fill: "#6CB4FF", delay: ".6s" },
  { cx: 136, cy: 105, fill: "#E5484D", delay: ".9s" },
  { cx: 162, cy: 110, fill: "#F2C14E", delay: "1.2s" },
  { cx: 194, cy: 106, fill: "#6CB4FF", delay: "1.5s" },
];

const delayStyle = (delay) => (delay ? { animationDelay: delay } : undefined);

// The "tap to shake" hint shows until the first shake, then never again.
const HINT_KEY = "ts.v3.shaken";
const shakenBefore = () => {
  try {
    return localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return false;
  }
};

// indoor: "17.6"; level 0..1 (house fill); smoke: the boiler burns; melt 0..1;
// label: the scene for screen readers; onShake: tap; height: CSS height.
export default function ChristmasScene({ indoor, level, smoke, melt, label, onShake, height = "250px" }) {
  const [hint, setHint] = React.useState(() => !shakenBefore());
  const shake = () => {
    if (hint) {
      setHint(false);
      try {
        localStorage.setItem(HINT_KEY, "1");
      } catch {
        /* just for this visit */
      }
    }
    onShake();
  };
  const rect = fillRect(level);
  const winColor = smoke ? "#FFC94D" : "#F6DFA0";
  const smTf = `translate(262 202) scale(${(1 + 0.3 * melt).toFixed(2)} ${(1 - 0.45 * melt).toFixed(2)})`;
  const puddleRx = (6 + 26 * melt).toFixed(1);
  return (
    <button
      type="button"
      aria-label={`${label} ${t("Tap to shake the snow.")}`}
      onClick={shake}
      style={{ display: "flex", justifyContent: "center", width: "100%", padding: 0, border: "none", background: "none", cursor: "pointer", borderRadius: 20 }}
    >
      <svg viewBox="0 0 320 250" aria-hidden="true" style={{ display: "block", height, width: "auto", maxWidth: "100%", borderRadius: 20 }}>
        <defs>
          <linearGradient id="ts-home-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#081430" />
            <stop offset="1" stopColor="#1D3A6B" />
          </linearGradient>
          <clipPath id="ts-home-house-x">
            <path d={HOUSE_PATH} />
          </clipPath>
        </defs>
        <rect width="320" height="250" fill="url(#ts-home-sky)" />
        <g fill="#FFFFFF">
          {SKY_STARS.map((s) => (
            <circle key={`${s.cx}-${s.cy}`} className="bulb" cx={s.cx} cy={s.cy} r={s.r} style={delayStyle(s.delay)} />
          ))}
        </g>
        <circle cx="276" cy="42" r="17" fill="#F6F2E9" />
        <circle cx="283" cy="36" r="15" fill="#0C1C3F" />
        <g className="sleigh" transform="translate(150 0)" fill="#F6F2E9" opacity="0.9">
          <ellipse cx="6" cy="66" rx="7" ry="3.2" />
          <circle cx="13" cy="62.5" r="2.1" />
          <path d="M1 69 l-1 5 M4 69 l0 5 M9 69 l1 5 M11 69 l2 5 M13 60.5 l-2 -4 M14 60.5 l2 -4" stroke="#F6F2E9" strokeWidth="1" fill="none" />
          <ellipse cx="24" cy="66" rx="7" ry="3.2" />
          <circle cx="31" cy="62.5" r="2.1" />
          <path d="M19 69 l-1 5 M22 69 l0 5 M27 69 l1 5 M29 69 l2 5 M31 60.5 l-2 -4 M32 60.5 l2 -4" stroke="#F6F2E9" strokeWidth="1" fill="none" />
          <path d="M31 66 L42 68" stroke="#F6F2E9" strokeWidth="0.8" />
          <path d="M42 68 h18 q6 0 8 -7 l1 -4 h-4 l-1 4 q-1 3 -5 3 h-17 z" />
          <path d="M40 72 h30 q4 0 4 -3" stroke="#F6F2E9" strokeWidth="1.4" fill="none" />
          <circle cx="55" cy="58" r="3.4" />
          <rect x="51.5" y="60" width="7" height="6" rx="2" />
        </g>
        <text x="16" y="30" fontFamily="Inter, sans-serif" fontSize="12" fill="#CFE0FF">
          {t("now")}
        </text>
        <text x="14" y="70" fontFamily="Sora, sans-serif" fontSize="40" fontWeight="700" fill="#FFFFFF">
          {indoor}°
        </text>
        <path d="M0 186 Q80 168 160 182 T320 176 V250 H0 Z" fill="#DCE6F5" />
        <path d="M0 206 Q60 197 120 200 L230 200 Q280 198 320 204 V250 H0 Z" fill="#EEF3FB" />
        <g>
          <rect x="44" y="196" width="10" height="10" fill="#6B4423" />
          <polygon points="49,112 22,158 76,158" fill="#1F6F43" />
          <polygon points="49,132 16,182 82,182" fill="#1F6F43" />
          <polygon points="49,154 12,206 86,206" fill="#1F6F43" />
          <polygon points="49,98 52.5,106 61,106 54,111 57,119 49,114 41,119 44,111 37,106 45.5,106" fill="#F2C14E" />
          {TREE_BULBS.map((b) => (
            <circle key={`${b.cx}-${b.cy}`} className="bulb" cx={b.cx} cy={b.cy} r="3" fill={b.fill} style={delayStyle(b.delay)} />
          ))}
          <ellipse cx="49" cy="205" rx="36" ry="4" fill="#FFFFFF" />
        </g>
        <g transform="translate(104 102) scale(0.5)">
          <g opacity={smoke ? 1 : 0} fill="#DCE6F5">
            <circle cx="176" cy="12" r="6" />
            <circle cx="188" cy="-4" r="8" />
            <circle cx="204" cy="-22" r="10" />
          </g>
          <rect x="164" y="24" width="20" height="40" rx="2" fill="#8A4B3A" stroke="#F6F2E9" strokeWidth="4" />
          <path d={HOUSE_PATH} fill="#3A2A22" />
          <rect x="0" y={rect.y} width="240" height={rect.height} fill="#FF8A3D" opacity="0.8" clipPath="url(#ts-home-house-x)" />
          <path d={HOUSE_PATH} fill="none" stroke="#F6F2E9" strokeWidth="5" strokeLinejoin="round" />
          <path d="M16 95 L120 11 L224 95" fill="none" stroke="#FFFFFF" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="160" y="18" width="28" height="10" rx="5" fill="#FFFFFF" />
          <rect x="52" y="112" width="36" height="30" rx="3" fill={winColor} stroke="#F6F2E9" strokeWidth="4" />
          <path d="M70 112 v30 M52 127 h36" stroke="#F6F2E9" strokeWidth="3" />
          <rect x="152" y="112" width="36" height="30" rx="3" fill={winColor} stroke="#F6F2E9" strokeWidth="4" />
          <path d="M170 112 v30 M152 127 h36" stroke="#F6F2E9" strokeWidth="3" />
          <rect x="108" y="150" width="24" height="46" rx="4" fill="#5A3322" stroke="#F6F2E9" strokeWidth="4" />
          <circle cx="120" cy="168" r="9" fill="none" stroke="#2E8B57" strokeWidth="5" />
          <path d="M114 177 L120 171 L126 177 Z" fill="#E5484D" />
          <path d="M30 100 Q75 116 120 100 Q165 116 210 100" fill="none" stroke="#2E5646" strokeWidth="2" />
          {HOUSE_BULBS.map((b) => (
            <circle key={`${b.cx}-${b.cy}`} className="bulb" cx={b.cx} cy={b.cy} r="6" fill={b.fill} style={delayStyle(b.delay)} />
          ))}
        </g>
        <ellipse cx="164" cy="201" rx="60" ry="5" fill="#FFFFFF" />
        <ellipse cx="262" cy="203" rx="24" ry="3.5" fill="#CFDDF0" />
        <ellipse cx="262" cy="203" rx={puddleRx} ry="4" fill="#BFD4F0" opacity="0.9" />
        <g transform={smTf}>
          <circle cx="0" cy="-22" r="22" fill="#FFFFFF" stroke="#DCE6F5" strokeWidth="2" />
          <circle cx="0" cy="-56" r="14" fill="#FFFFFF" stroke="#DCE6F5" strokeWidth="2" />
          <rect x="-14" y="-45" width="28" height="6" rx="3" fill="#E5484D" />
          <rect x="6" y="-45" width="6" height="16" rx="2" fill="#E5484D" />
          <circle cx="-5" cy="-59" r="1.8" fill="#1A1A1A" />
          <circle cx="5" cy="-59" r="1.8" fill="#1A1A1A" />
          <polygon points="0,-55 13,-52.5 0,-50.5" fill="#F28C28" />
          <rect x="-11" y="-82" width="22" height="14" fill="#1A1A1A" />
          <rect x="-16" y="-70" width="32" height="4" fill="#1A1A1A" />
          <path d="M-20 -30 l-16 -12 M-31 -38 l-4 -6 M20 -30 l16 -12 M31 -38 l4 -6" stroke="#6B4423" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="0" cy="-26" r="2" fill="#1A1A1A" />
          <circle cx="0" cy="-16" r="2" fill="#1A1A1A" />
        </g>
        {hint ? (
          <text x="160" y="243" textAnchor="middle" fontFamily="Inter, sans-serif" fontSize="10" fill="#4A5E80">
            {t("tap to shake the snow")}
          </text>
        ) : null}
      </svg>
    </button>
  );
}

// Flakes over the whole screen; each shake adds flakes and moves them.
export function Snowfall({ shakes }) {
  const flakes = useMemo(() => {
    const n = 28 + (shakes % 3) * 16;
    const list = [];
    for (let i = 0; i < n; i++) {
      const size = 3 + (i % 3) * 1.6;
      list.push({
        position: "absolute",
        left: `${(i * 37 + shakes * 11) % 100}%`,
        top: `${(i * 97 + shakes * 53) % 1220}px`,
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: "50%",
        background: "#FFFFFF",
        opacity: (0.55 + (i % 4) * 0.12).toFixed(2),
        animation: `ts-fall ${10 + (i % 5) * 2}s linear ${(-((i * 1.7) % 12)).toFixed(1)}s infinite`,
      });
    }
    return list;
  }, [shakes]);
  return (
    <div
      aria-hidden="true"
      style={{
        position: "fixed",
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        margin: "0 auto",
        maxWidth: 480,
        zIndex: 30,
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      {flakes.map((style, i) => (
        <span key={i} className="flake" style={style} />
      ))}
    </div>
  );
}

const GARLAND = Array.from({ length: 12 }, (_, i) => {
  const x = 16 + i * 32.5;
  return {
    x: x.toFixed(1),
    y: (8 + 3 * Math.abs(Math.sin((x / 65) * Math.PI))).toFixed(1),
    c: ["#E5484D", "#F2C14E", "#6CB4FF", "#4CC38A"][i % 4],
    delay: `${(i * 0.23).toFixed(2)}s`,
  };
});

// The garland just above the bottom navigation (nav: 8 + 50 + 14 px + border).
export function Garland() {
  return (
    <svg
      aria-hidden="true"
      width="100%"
      viewBox="0 0 390 18"
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        margin: "0 auto",
        maxWidth: 480,
        height: "auto",
        // Hangs over the top edge of the nav, clear of the Home buttons above it.
        bottom: "calc(58px + var(--safe-bottom))",
        zIndex: 21,
        pointerEvents: "none",
        display: "block",
      }}
    >
      <path d="M0 3 Q32 14 65 3 T130 3 T195 3 T260 3 T325 3 T390 3" fill="none" stroke="#2E5646" strokeWidth="1.5" />
      {GARLAND.map((g) => (
        <circle key={g.x} className="bulb" cx={g.x} cy={g.y} r="4" fill={g.c} style={{ animationDelay: g.delay }} />
      ))}
    </svg>
  );
}
