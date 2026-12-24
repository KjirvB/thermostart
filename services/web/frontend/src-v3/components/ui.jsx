// Shared building blocks of the v3 app. Styles: theme.css (ts-* classes).
import React, { useEffect, useRef, useState } from "react";
import { t, tc } from "../../src/lib/i18n.js";
import { useStore } from "../store.jsx";

// ── routing (hash based: #/schedule/week?day=3) ──

export function parseHash(hash = window.location.hash) {
  const raw = hash.replace(/^#/, "") || "/";
  const [path, query = ""] = raw.split("?");
  return { path: path || "/", query: Object.fromEntries(new URLSearchParams(query)) };
}

export function useRoute() {
  const [route, setRoute] = useState(parseHash());
  useEffect(() => {
    const on = () => {
      setRoute(parseHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export function navigate(to) {
  window.location.hash = to.startsWith("#") ? to : `#${to}`;
}

// ── icons (24 px grid, stroke) ──

const ICONS = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />,
  schedule: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  agenda: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  boiler: <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 1 1.5 2 2 3 2-.5-2.5-1-4.5 0-7z" />,
  settings: (
    <>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronLeft: <path d="M15 6l-6 6 6 6" />,
  flame: <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 1 1.5 2 2 3 2-.5-2.5-1-4.5 0-7z" />,
  drop: <path d="M12 3.5c3 4 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-7 6-11z" />,
  pause: <path d="M9 6v12M15 6v12" />,
  play: <path d="M8 5.5v13l10-6.5z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4M12 17.5v.5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.5" />
    </>
  ),
  offline: (
    <>
      <path d="M3 9a14 14 0 0 1 18 0M6.5 12.5a9 9 0 0 1 11 0M10 16a4 4 0 0 1 4 0" />
      <path d="M4 4l16 16" />
    </>
  ),
  trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13" />,
  edit: <path d="M4 20h4L19 9l-4-4L4 16z" />,
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  thermometer: <path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z" />,
  download: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
};

export function Icon({ name, size = 22, strokeWidth = 2, style, title }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : "true"}
      role={title ? "img" : undefined}
      aria-label={title}
      style={{ flexShrink: 0, ...style }}
    >
      {ICONS[name] || null}
    </svg>
  );
}

// ── page parts ──

// back: hash path, e.g. "/settings"; backLabel: its screen name.
export function Header({ back, backLabel, title, sub, right, children }) {
  return (
    <header className="ts-header">
      {back ? (
        <a className="ts-back" href={`#${back}`}>
          ← {backLabel}
        </a>
      ) : null}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <h1 className="ts-h1">{title}</h1>
          {sub ? <p className="ts-sub">{sub}</p> : null}
        </div>
        {right}
      </div>
      {children}
    </header>
  );
}

const TABS = [
  { path: "/", icon: "home", label: "Home", match: (p) => p === "/" || p === "/history" },
  { path: "/schedule", icon: "schedule", label: "Schedule", match: (p) => p.startsWith("/schedule") || p === "/programs" },
  { path: "/agenda", icon: "agenda", label: "Agenda", match: (p) => p.startsWith("/agenda") },
  { path: "/boiler", icon: "boiler", label: "Boiler", match: (p) => p === "/boiler" || p === "/energy" },
  { path: "/settings", icon: "settings", label: "Settings", match: (p) => p === "/settings" || p === "/account" },
];

// The Boiler tab is hidden for on/off boilers (no readings); its page is then
// reached from Settings, which is highlighted instead.
export function Nav({ path }) {
  const { model } = useStore();
  const onoff = model?.live?.boiler_mode === "onoff";
  const tabs = onoff ? TABS.filter((x) => x.icon !== "boiler") : TABS;
  return (
    <nav className="ts-nav" aria-label={t("Main")}>
      {tabs.map((tab) => {
        const active = tab.match(path) || (onoff && path === "/boiler" && tab.icon === "settings");
        return (
          <a key={tab.path} href={`#${tab.path}`} aria-current={active ? "page" : undefined}>
            <Icon name={tab.icon} />
            {tc("screen", tab.label)}
          </a>
        );
      })}
    </nav>
  );
}

// ── controls ──

// options: [{value, label}]; renders a radio group.
export function Segmented({ options, value, onChange, label, disabled }) {
  return (
    <div className="ts-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={disabled}
          onClick={() => o.value !== value && onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      className="ts-switch"
      aria-checked={!!checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

// A − value + control. value and step in the unit shown (e.g. °C).
export function Stepper({ value, min, max, step = 0.5, onChange, format = (v) => v, label, size = 44 }) {
  const clamp = (v) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 10 }} role="group" aria-label={label}>
      <button
        type="button"
        className="ts-icon-btn"
        style={{ width: size, height: size }}
        aria-label={t("Lower")}
        disabled={value <= min}
        onClick={() => onChange(clamp(value - step))}
      >
        <Icon name="minus" size={18} />
      </button>
      <span style={{ minWidth: 56, textAlign: "center", fontWeight: 600, fontVariantNumeric: "tabular-nums" }} aria-live="polite">
        {format(value)}
      </span>
      <button
        type="button"
        className="ts-icon-btn"
        style={{ width: size, height: size }}
        aria-label={t("Higher")}
        disabled={value >= max}
        onClick={() => onChange(clamp(value + step))}
      >
        <Icon name="plus" size={18} />
      </button>
    </div>
  );
}

// ── overlays ──

function useEscape(open, onClose) {
  useEffect(() => {
    if (!open) return undefined;
    const on = (e) => e.key === "Escape" && onClose && onClose();
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [open, onClose]);
}

// A bottom sheet. Closes on the scrim, Escape or the close button.
export function Sheet({ open, onClose, title, children }) {
  useEscape(open, onClose);
  const ref = useRef(null);
  useEffect(() => {
    if (open && ref.current) ref.current.focus();
  }, [open]);
  if (!open) return null;
  return (
    <div className="ts-scrim" onClick={onClose}>
      <div
        className="ts-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ts-sheet-grip" />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 16px 0 24px" }}>
          <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 600 }}>{title}</h2>
          <button type="button" className="ts-icon-btn" aria-label={t("Close")} onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// A confirm dialog. danger makes the confirm button red.
export function Confirm({ open, title, body, confirmLabel, cancelLabel, danger, onConfirm, onCancel }) {
  useEscape(open, onCancel);
  if (!open) return null;
  return (
    <div className="ts-scrim" style={{ alignItems: "center" }} onClick={onCancel}>
      <div className="ts-dialog" role="alertdialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {typeof body === "string" ? <p>{body}</p> : body}
        <div className="actions">
          <button type="button" className="ts-btn secondary" onClick={onCancel}>
            {cancelLabel || t("Cancel")}
          </button>
          <button
            type="button"
            className="ts-btn"
            style={danger ? { background: "#B42318" } : undefined}
            onClick={onConfirm}
            autoFocus
          >
            {confirmLabel || t("OK")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useStore();
  return (
    <div className="ts-toasts" role="status" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`ts-toast ${x.kind === "error" ? "error" : ""}`}>
          <span>{x.message}</span>
          {x.action ? (
            <button
              type="button"
              onClick={() => {
                x.action.run();
                dismissToast(x.id);
              }}
            >
              {x.action.label}
            </button>
          ) : (
            <button type="button" aria-label={t("Close")} onClick={() => dismissToast(x.id)}>
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// ── states ──

export function Skeleton({ height = 20, width = "100%", style }) {
  return <div className="ts-skeleton" style={{ height, width, ...style }} aria-hidden="true" />;
}

export function LoadFailed({ onRetry, message }) {
  return (
    <section className="ts-card" role="alert">
      <p style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{t("Couldn't load the thermostat")}</p>
      <p className="ts-note">{message || t("Check your connection. The thermostat keeps running its schedule.")}</p>
      <button type="button" className="ts-btn block" style={{ marginTop: 12 }} onClick={onRetry}>
        {t("Try again")}
      </button>
    </section>
  );
}

// ⓘ: an explanation one tap away instead of on the screen. title names the
// sheet; children are short paragraphs (<p>), each one or two sentences.
export function InfoButton({ title, children, size = 44 }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={t("About: {title}", { title })}
        onClick={() => setOpen(true)}
        style={{
          width: size,
          height: size,
          flexShrink: 0,
          border: "none",
          background: "transparent",
          color: "var(--t5E6472, #5E6472)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 0,
        }}
      >
        <Icon name="info" size={20} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={title}>
        <div className="ts-info">{children}</div>
      </Sheet>
    </>
  );
}
