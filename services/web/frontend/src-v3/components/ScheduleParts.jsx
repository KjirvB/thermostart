// The schedule helpers (src/lib/blocks.js) plus the arrows on a draggable time.
import React from "react";

export * from "../../src/lib/blocks.js";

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
