// A date or time field for the exception editor that looks like the design's
// pill ("Sat 12 Dec", "17:00") but is a native <input type="date|time">
// underneath: the input is transparent and covers the pill, so tapping it
// opens the system picker and keyboard users type into it as usual.
import React, { useRef, useState } from "react";

export function AgendaPickerField({ type, value, display, label, onChange, invalid = false, strong = false }) {
  const ref = useRef(null);
  const [focused, setFocused] = useState(false);

  const openPicker = () => {
    try {
      ref.current?.showPicker?.();
    } catch {
      /* not supported here: the input still takes typing */
    }
  };

  return (
    <span
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        height: 44,
        padding: "0 12px",
        borderRadius: 12,
        border: invalid ? "2px solid #B42318" : "none",
        background: "var(--bFFFFFF, #FFFFFF)",
        color: "var(--t17181C, #17181C)",
        fontSize: 14,
        fontWeight: strong ? 600 : 500,
        whiteSpace: "nowrap",
        outline: focused ? "3px solid #2563EB" : "none",
        outlineOffset: 2,
      }}
    >
      <span aria-hidden="true">{display}</span>
      <input
        ref={ref}
        type={type}
        value={value}
        step={type === "time" ? 60 : undefined}
        aria-label={label}
        aria-invalid={invalid || undefined}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value);
        }}
        onClick={openPicker}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          margin: 0,
          padding: 0,
          border: 0,
          opacity: 0,
          cursor: "pointer",
          fontSize: 16, // keeps iOS from zooming in
        }}
      />
    </span>
  );
}
