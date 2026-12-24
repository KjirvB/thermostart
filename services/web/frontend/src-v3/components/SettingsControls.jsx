// Controls of the Settings and Account screens, drawn as Settings.dc.html
// draws them: segmented choices on the page grey inside a white card, a dark
// switch, and white link cards with a chevron.
import React from "react";

export const MUTED = "var(--t5E6472, #5E6472)";
export const DIVIDER = "1px solid var(--lECEEF3, #ECEEF3)";
export const ROW_TITLE = { fontSize: 15, fontWeight: 500 };
export const ROW_SUB = { fontSize: 12, fontWeight: 400, color: MUTED, marginTop: 2 };

// options: [{value, label}]; a radio group.
export function SettingsSegmented({ options, value, onChange, label }) {
  return (
    <div
      className="ts-seg"
      role="radiogroup"
      aria-label={label}
      style={{ marginTop: 8, gap: 0, background: "var(--bF3F4F7, #F3F4F7)" }}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          style={{ height: 44 }}
          onClick={() => o.value !== value && onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SettingsSwitch({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        width: 52,
        height: 32,
        flexShrink: 0,
        border: "none",
        borderRadius: 16,
        padding: 3,
        display: "flex",
        justifyContent: checked ? "flex-end" : "flex-start",
        background: checked ? "var(--b17181C, #17181C)" : "var(--bD6D9E0, #D6D9E0)",
      }}
    >
      <span style={{ width: 26, height: 26, borderRadius: "50%", background: "var(--bFFFFFF, #FFFFFF)" }} />
    </button>
  );
}

// A white card that opens another screen: title, a line below, a chevron.
export function SettingsLinkCard({ href, title, sub }) {
  return (
    <a
      href={href}
      style={{
        margin: "0 16px",
        minHeight: 64,
        padding: "10px 16px",
        background: "var(--bFFFFFF, #FFFFFF)",
        borderRadius: 24,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        color: "var(--t17181C, #17181C)",
        textDecoration: "none",
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={ROW_TITLE}>{title}</div>
        {sub ? <div style={ROW_SUB}>{sub}</div> : null}
      </div>
      <Chevron />
    </a>
  );
}

export function Chevron() {
  return (
    <span aria-hidden="true" style={{ fontSize: 18, color: MUTED }}>
      ›
    </span>
  );
}

// A section label above a card (the design's h2).
export function SettingsLabel({ children }) {
  return <h2 className="ts-label">{children}</h2>;
}

// The white card of a section.
export function SettingsCard({ children, style }) {
  return (
    <section
      style={{ margin: "0 16px", padding: "4px 16px", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 24, ...style }}
    >
      {children}
    </section>
  );
}
