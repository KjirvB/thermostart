// The house on Home (design: Main.dc.html). It fills up to the room
// temperature's level; smoke rises from the chimney while the boiler burns.
import React from "react";
import { t } from "../../src/lib/i18n.js";

export const HOUSE_PATH = "M120 10 L226 96 L206 96 L206 192 Q206 196 202 196 L38 196 Q34 196 34 192 L34 96 L14 96 Z";

// The fill rectangle for a level from 0 (empty) to 1 (full).
export function fillRect(level) {
  return { y: (196 - level * 186).toFixed(1), height: (level * 186 + 4).toFixed(1) };
}

// indoor: "17.6"; level 0..1; fill: colour; dashed: no contact; label: what a
// screen reader says; height: CSS height (the width follows).
export default function House({ indoor, level, fill, dashed, smoke, label, height = "200px" }) {
  const rect = fillRect(level);
  return (
    <svg viewBox="0 -20 240 220" role="img" aria-label={label} style={{ height, width: "auto", maxWidth: "100%", display: "block" }}>
      <defs>
        <clipPath id="ts-home-house">
          <path d={HOUSE_PATH} />
        </clipPath>
      </defs>
      <g opacity={smoke ? 1 : 0} fill="none" stroke="#B8BDC8" strokeWidth="3">
        <circle cx="176" cy="12" r="4" />
        <circle cx="186" cy="0" r="5.5" />
        <circle cx="199" cy="-12" r="7" />
      </g>
      <rect x="164" y="24" width="20" height="40" rx="2" style={{ fill: "var(--sfECEEF3, #ECEEF3)" }} stroke="#17181C" strokeWidth="3" />
      <path d={HOUSE_PATH} style={{ fill: "var(--sfECEEF3, #ECEEF3)" }} />
      <rect x="0" y={rect.y} width="240" height={rect.height} fill={fill} clipPath="url(#ts-home-house)" />
      <path
        d={HOUSE_PATH}
        fill="none"
        style={{ stroke: "var(--ss17181C, #17181C)" }}
        strokeWidth="3"
        strokeLinejoin="round"
        strokeDasharray={dashed ? "8 8" : "none"}
      />
      <rect x="108" y="158" width="24" height="38" rx="4" fill="none" style={{ stroke: "var(--ss17181C, #17181C)" }} strokeWidth="3" />
      <text x="120" y="82" textAnchor="middle" fontFamily="Inter, sans-serif" fontSize="12" style={{ fill: "var(--sf3A3F4B, #3A3F4B)" }}>
        {t("now")}
      </text>
      <text
        x="120"
        y="138"
        textAnchor="middle"
        fontFamily="Sora, sans-serif"
        fontSize="42"
        fontWeight="700"
        style={{ fill: "var(--sf17181C, #17181C)" }}
      >
        {indoor}°
      </text>
    </svg>
  );
}
