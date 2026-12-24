// Shared pieces: icons, status, segmented buttons, steppers, sheets, messages.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { shortTemp } from "../lib/blocks.js";
import { program } from "../lib/schedule.js";
import { useStore } from "../store.jsx";

const PATHS = {
  home: <path d="M3 12l9-9 9 9M5 10v10h14V10" />,
  schedule: <path d="M4 5h16v15H4zM4 10h16M8 3v4M16 3v4" />,
  agenda: <path d="M3 5h18v14H3zM7 10h10M7 14h6" />,
  boiler: <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 1 1.5 2 2 3 2-.5-2.5-1-4.5 0-7z" />,
  settings: (
    <>
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </>
  ),
  next: <path d="M9 6l6 6-6 6" />,
  back: <path d="M15 6l-6 6 6 6" />,
  trend: <path d="M4 19V5M4 19h16M8 15l4-5 3 3 5-6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  drop: <path d="M12 4c3 3.7 5 6.2 5 9a5 5 0 0 1-10 0c0-2.8 2-5.3 5-9z" />,
};

export function Icon({ name, size = 20, color }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={color ? { color } : undefined}
    >
      {PATHS[name]}
    </svg>
  );
}

// The colours of a program: the strong one, and the soft one behind a block.
export const strong = (key) => `var(--p-${key})`;
export const soft = (key) => `var(--p-${key}-b)`;
export const Swatch = ({ color }) => <span className="sw" aria-hidden="true" style={{ background: color }} />;

// Is the thermostat there, and has it picked up the last change?
export function Status() {
  const { model } = useStore();
  const live = model?.live;
  if (!live || live.online === null || live.online === undefined) return null;
  const [color, text] = !live.online
    ? ["var(--bad)", t("Offline")]
    : live.synced === false
      ? ["var(--warn)", t("Sending…")]
      : ["var(--good)", t("Online")];
  return (
    <span className="status" role="status">
      <span className="dot" aria-hidden="true" style={{ background: color }} />
      {text}
    </span>
  );
}

export function Head({ eyebrow, title, back, children }) {
  return (
    <header className="head">
      <div className="grow">
        {back ? (
          <a className="sublink" href={`#${back.to}`}>
            <Icon name="back" size={14} />
            {back.label}
          </a>
        ) : null}
        {eyebrow ? <p className="lab">{eyebrow}</p> : null}
        <h1 className="d">{title}</h1>
      </div>
      {children}
      <Status />
    </header>
  );
}

// options: [{ value, label }]
export function Segmented({ label, value, options, onChange, className = "wide" }) {
  return (
    <div className={`seg ${className}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const SEND_DELAY = 800;

// A value the user is still changing. It shows at once and is sent a moment
// after the last step (or on flush), so tapping + five times is one save.
// Whatever still waits is sent when the screen closes.
export function useDelayed(saved, send) {
  const [draft, setDraft] = useState(null);
  const pending = useRef(null);
  const timer = useRef(null);
  const latest = useRef(null);
  latest.current = { saved, send };

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const value = pending.current;
    pending.current = null;
    setDraft(null);
    if (value !== null && value !== latest.current.saved) latest.current.send(value);
  }, []);
  const change = useCallback(
    (value, wait = true) => {
      pending.current = value;
      setDraft(value);
      clearTimeout(timer.current);
      if (wait) timer.current = setTimeout(flush, SEND_DELAY);
    },
    [flush]
  );
  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    pending.current = null;
    setDraft(null);
  }, []);
  useEffect(() => flush, [flush]);
  return { value: draft ?? saved, editing: draft !== null, change, flush, cancel };
}

export function Stepper({ value, min, max, step = 5, format, onSave, downLabel, upLabel, slim = false }) {
  const edit = useDelayed(value, onSave);
  // A value between two steps goes to the nearest step first.
  const move = (dir) => {
    const next = dir > 0 ? Math.floor(edit.value / step) * step + step : Math.ceil(edit.value / step) * step - step;
    edit.change(Math.min(max, Math.max(min, next)));
  };
  return (
    <span className={`stepper${slim ? " slim" : ""}`}>
      <button type="button" className="round" aria-label={downLabel} disabled={edit.value <= min} onClick={() => move(-1)}>
        −
      </button>
      <span aria-live="polite">{format(edit.value)}</span>
      <button type="button" className="round" aria-label={upLabel} disabled={edit.value >= max} onClick={() => move(1)}>
        +
      </button>
    </span>
  );
}

const PROGRAM_ORDER = ["home", "comfort", "not_home", "anti_freeze", "pause"];

export function ProgramPick({ value, onChange }) {
  const { model } = useStore();
  return (
    <div className="pick" role="group" aria-label={t("Program")}>
      {PROGRAM_ORDER.map((key) => (
        <button
          key={key}
          type="button"
          className="chip"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          style={{ background: soft(key) }}
        >
          <Swatch color={strong(key)} />
          {t(program(key).name)}
          <span className="m">{shortTemp(model.predefined_temperatures?.[key])}</span>
        </button>
      ))}
    </div>
  );
}

// A modal <dialog>: the browser keeps the focus inside and Escape closes it.
export function Sheet({ label, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="sheet-in">{children}</div>
    </dialog>
  );
}

export function Confirm({ title, body, action, onConfirm, onClose }) {
  return (
    <Sheet label={title} onClose={onClose}>
      <h1 className="d" style={{ fontSize: 22 }}>
        {title}
      </h1>
      <p style={{ fontSize: 14, lineHeight: 1.5 }}>{body}</p>
      <div className="row">
        <button type="button" className="btn big grow" onClick={onClose}>
          {t("Cancel")}
        </button>
        <button type="button" className="btn big danger grow" onClick={onConfirm}>
          {action}
        </button>
      </div>
    </Sheet>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useStore();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className="toast" role={x.error ? "alert" : undefined}>
          <span className="grow">{x.message}</span>
          {x.action ? (
            <button
              type="button"
              onClick={() => {
                dismiss(x.id);
                x.action.run();
              }}
            >
              {x.action.label}
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
