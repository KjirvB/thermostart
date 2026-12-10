// Settings (#/settings): the wall thermostat's settings, this app's look,
// stored messages, boiler connection, firmware and the account link.
// Design: Settings.dc.html. Every thermostat setting is saved at once with
// actions.saveSettings (rolled back with a message if the server refuses).
import React, { useEffect, useRef, useState } from "react";
import { downloadFirmware } from "../api.js";
import { deg, hhmm } from "../format.js";
import { langFromLocale, t } from "../i18n.js";
import { hasHotWaterControl, localFromEpoch } from "../schedule.js";
import { useStore } from "../store.jsx";
import {
  Chevron,
  DIVIDER,
  MUTED,
  ROW_SUB,
  ROW_TITLE,
  SettingsCard,
  SettingsLabel,
  SettingsLinkCard,
  SettingsSegmented,
  SettingsSwitch,
} from "../components/SettingsControls.jsx";

// The thermostat's languages. Names are shown in their own language, so they
// are not translated; the app itself has text for the languages in i18n.js.
const LANGUAGES = [
  ["nl-NL", "Nederlands"],
  ["en-GB", "English"],
  ["fr-FR", "Français"],
  ["de-DE", "Deutsch"],
];

// Firmware images the server patches with its address (ts/utils.py
// FIRMWARE_VERSIONS); a patched image reports its version + 101.
const FIRMWARE_IMAGES = { 1: 20141018, 2: 30020018, 3: 30030030, 4: 30040043, 5: 30050046 };
const PATCHED_MINOR = 101;
const HARDWARE = [1, 2, 3, 4, 5];

const RETENTION_MAX = 3650; // the server's limit
const RETENTION_CHIPS = [
  [90, "90 days"],
  [365, "1 year"],
  [400, "400 days"],
  [0, "Forever"],
];

const quietButton = {
  height: 44,
  borderRadius: 12,
  border: "1px solid var(--lD6D9E0, #D6D9E0)",
  background: "transparent",
  color: "var(--t17181C, #17181C)",
  fontSize: 14,
  fontWeight: 600,
};

export default function Settings({ theme }) {
  const { model } = useStore();
  return (
    <>
      <header className="ts-header">
        <div style={{ fontSize: 13, color: MUTED }}>{t("Thermostat {id}", { id: model.hardware_id })}</div>
        <h1 className="ts-h1" style={{ marginTop: 2 }}>
          {t("Settings")}
        </h1>
        <p className="ts-sub">{t("Changes go to the thermostat at its next check-in, every few seconds.")}</p>
      </header>
      <WallThermostat />
      <WhilePaused />
      <ThisApp theme={theme} />
      <HistoryData />
      <BoilerConnection />
      <Firmware />
      <SettingsLabel>{t("Account")}</SettingsLabel>
      <SettingsLinkCard href="#/account" title={model.hardware_id} sub={t("Location, sign out")} />
    </>
  );
}

// ── wall thermostat ──

function WallThermostat() {
  const { model, actions } = useStore();
  const save = (patch) => actions.saveSettings(patch).catch(() => {});
  const locale = model.locale || "en-GB";
  const languages = LANGUAGES.some(([code]) => code === locale) ? LANGUAGES : [...LANGUAGES, [locale, locale]];
  const languageName = (code, name) =>
    langFromLocale(code) === "en" && !code.toLowerCase().startsWith("en") ? `${name} ${t("(app in English)")}` : name;

  return (
    <>
      <SettingsLabel>{t("Wall thermostat")}</SettingsLabel>
      <SettingsCard>
        <Correction />
        <div style={{ padding: "12px 0", borderBottom: DIVIDER }}>
          <div style={ROW_TITLE}>{t("When idle, the screen shows")}</div>
          <SettingsSegmented
            label={t("When idle, the screen shows")}
            value={model.sd ?? 0}
            onChange={(sd) => save({ sd })}
            options={[
              { value: 0, label: t("Temperature") },
              { value: 1, label: t("Clock") },
            ]}
          />
        </div>
        <Brightness />
        <div style={{ padding: "12px 0", borderBottom: DIVIDER }}>
          <div style={ROW_TITLE}>{t("Status light")}</div>
          <SettingsSegmented
            label={t("Status light")}
            value={model.sl ?? 2}
            onChange={(sl) => save({ sl })}
            options={[
              { value: 0, label: t("Off") },
              { value: 1, label: t("Only errors") },
              { value: 2, label: t("On") },
            ]}
          />
        </div>
        <label style={{ minHeight: 64, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <span style={ROW_TITLE}>
            {t("Language")}
            <span style={{ ...ROW_SUB, display: "block" }}>{t("Thermostat and app")}</span>
          </span>
          <select
            value={locale}
            onChange={(e) => save({ locale: e.target.value })}
            style={{
              height: 44,
              maxWidth: "62%",
              padding: "0 10px",
              borderRadius: 12,
              border: "1px solid var(--lD6D9E0, #D6D9E0)",
              background: "var(--bF3F4F7, #F3F4F7)",
              fontSize: 14,
              color: "var(--t17181C, #17181C)",
            }}
          >
            {languages.map(([code, name]) => (
              <option key={code} value={code}>
                {languageName(code, name)}
              </option>
            ))}
          </select>
        </label>
      </SettingsCard>
    </>
  );
}

// Temperature correction, ±2.5° in 0.5° steps (ta in tenths).
//
// The thermostat reports its room temperature with its correction applied
// (what its screen shows). A new correction reaches it at its next check-in,
// so until it has checked in twice more the reading still carries the old one.
function Correction() {
  const { model, actions } = useStore();
  const ta = model.ta || 0;
  const lastSeen = model.live?.last_seen || 0;
  const synced = !!model.live?.synced;
  const [inForce, setInForce] = useState(null); // {ta, seen} while a change is on its way

  useEffect(() => {
    if (inForce && synced && lastSeen > inForce.seen + 10) setInForce(null);
  }, [inForce, synced, lastSeen]);

  const change = (next) => {
    if (next === ta) return;
    setInForce((cur) => cur || { ta, seen: lastSeen });
    actions.saveSettings({ ta: next }).catch(() => setInForce(null));
  };
  const up = Math.min(25, Math.floor(ta / 5) * 5 + 5);
  const down = Math.max(-25, Math.ceil(ta / 5) * 5 - 5);

  const room = model.room_temperature;
  const measured = room ? room - (inForce ? inForce.ta : ta) : null;
  const value = `${ta > 0 ? "+" : ""}${(ta / 10).toFixed(1)}°`;
  const stepButton = {
    width: 44,
    height: 44,
    border: "none",
    background: "transparent",
    fontSize: 18,
    color: "var(--t17181C, #17181C)",
  };

  return (
    <div style={{ minHeight: 72, display: "flex", alignItems: "center", gap: 10, borderBottom: DIVIDER }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={ROW_TITLE}>{t("Temperature correction")}</div>
        {measured !== null ? (
          <div style={ROW_SUB}>
            {t("Measures {measured}, shows {shown}", { measured: deg(measured), shown: deg(measured + ta) })}
          </div>
        ) : null}
      </div>
      <div
        role="group"
        aria-label={t("Temperature correction")}
        style={{ display: "flex", alignItems: "center", background: "var(--bF3F4F7, #F3F4F7)", borderRadius: 14 }}
      >
        <button
          type="button"
          aria-label={t("Correct down half a degree")}
          disabled={ta <= -25}
          onClick={() => change(down)}
          style={stepButton}
        >
          −
        </button>
        <span
          aria-live="polite"
          style={{ width: 46, textAlign: "center", fontSize: 14, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}
        >
          {value}
        </span>
        <button
          type="button"
          aria-label={t("Correct up half a degree")}
          disabled={ta >= 25}
          onClick={() => change(up)}
          style={stepButton}
        >
          +
        </button>
      </div>
    </div>
  );
}

// Brightness when idle, 0–100 in steps of 25. Saved once the slider rests,
// so a drag sends one change instead of one per step.
function Brightness() {
  const { model, actions } = useStore();
  const [draft, setDraft] = useState(null);
  const pending = useRef(null);
  const timer = useRef(null);

  const flush = () => {
    clearTimeout(timer.current);
    timer.current = null;
    const value = pending.current;
    pending.current = null;
    if (value === null) return;
    actions.saveSettings({ dim: value }).catch(() => {});
    setDraft(null);
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  // Leaving the screen saves a change that is still waiting.
  useEffect(() => () => flushRef.current(), []);

  const onChange = (e) => {
    const value = Number(e.target.value);
    setDraft(value);
    pending.current = value;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flushRef.current(), 400);
  };
  const value = draft ?? model.dim ?? 100;

  return (
    <label style={{ display: "block", padding: "12px 0", borderBottom: DIVIDER }}>
      <span style={{ ...ROW_TITLE, display: "flex", justifyContent: "space-between" }}>
        {t("Brightness when idle")}
        <span style={{ color: MUTED, fontWeight: 400 }}>{value}%</span>
      </span>
      <input
        type="range"
        min="0"
        max="100"
        step="25"
        value={value}
        onChange={onChange}
        style={{ margin: "10px 0 0", width: "100%", height: 32, accentColor: "var(--b17181C, #17181C)" }}
      />
      <span aria-hidden="true" style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: MUTED }}>
        <span>{t("Off")}</span>
        <span>25</span>
        <span>50</span>
        <span>75</span>
        <span>{t("Full")}</span>
      </span>
    </label>
  );
}

// ── while paused ──

function WhilePaused() {
  const { model } = useStore();
  const parts = [deg(model.pause_setpoint)];
  if (hasHotWaterControl(model)) parts.push(model.pause_dhw ? t("hot water ready") : t("hot water saving"));
  return (
    <>
      <SettingsLabel>{t("While paused")}</SettingsLabel>
      <SettingsLinkCard href="#/programs" title={t("Pause temperature & hot water")} sub={parts.join(" · ")} />
    </>
  );
}

// ── this app (only this browser: prefs in localStorage) ──

function ThisApp({ theme }) {
  const { prefs, setPrefs } = useStore();
  const linkRow = {
    minHeight: 56,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    color: "var(--t17181C, #17181C)",
    textDecoration: "none",
  };
  return (
    <>
      <SettingsLabel>{t("This app")}</SettingsLabel>
      <SettingsCard>
        <div style={{ padding: "12px 0", borderBottom: DIVIDER }}>
          <div style={ROW_TITLE}>{t("Appearance")}</div>
          <SettingsSegmented
            label={t("Appearance")}
            value={prefs.appearance}
            onChange={(appearance) => setPrefs({ appearance })}
            options={[
              { value: "light", label: t("Light") },
              { value: "dark", label: t("Dark") },
              { value: "system", label: t("System") },
            ]}
          />
          {theme === "christmas" ? (
            <p className="ts-note" style={{ marginTop: 8 }}>
              {t("The Christmas colours are on now; this applies when they're off.")}
            </p>
          ) : null}
        </div>
        <div style={{ padding: "12px 0", borderBottom: DIVIDER }}>
          <div style={ROW_TITLE}>{t("Christmas surprise")}</div>
          <div style={ROW_SUB}>
            {t(
              "Turns up by itself in December: a snowy night on Home, a snowman who melts when you turn the heat up. Tap the house to shake the snow."
            )}
          </div>
          <SettingsSegmented
            label={t("Christmas surprise")}
            value={prefs.christmas}
            onChange={(christmas) => setPrefs({ christmas })}
            options={[
              { value: "off", label: t("Off") },
              { value: "december", label: t("In December") },
              { value: "always", label: t("Always") },
            ]}
          />
        </div>
        <a href="/ui/switch?to=v2" style={{ ...linkRow, borderBottom: DIVIDER }}>
          <span style={ROW_TITLE}>{t("Switch to the v2 design")}</span>
          <Chevron />
        </a>
        <a href="/ui/switch?to=classic" style={linkRow}>
          <span style={ROW_TITLE}>{t("Switch to the classic design")}</span>
          <Chevron />
        </a>
      </SettingsCard>
    </>
  );
}

// ── history data ──

const daysLabel = (days) => (days === 0 ? t("forever") : t("{n} days", { n: days }));

function HistoryData() {
  const { model, actions } = useStore();
  const saved = model.log_retention_days ?? 0;
  const [text, setText] = useState(null); // the number field, while it differs from the saved value
  const [saving, setSaving] = useState(false);

  const draft = text === null ? saved : /^\d+$/.test(text.trim()) ? Math.min(RETENTION_MAX, parseInt(text, 10)) : NaN;
  const valid = !Number.isNaN(draft);
  const changed = text !== null && (!valid || draft !== saved);
  // Shortening the period deletes messages (the server removes them gradually).
  const shrinks = valid && draft !== 0 && (saved === 0 || draft < saved);
  const warning =
    saved === 0
      ? t("Keeping {n} days deletes every message older than that. History loses that time. This can't be undone.", {
          n: draft,
        })
      : t("Keeping {n} days deletes the oldest {d} days of messages. History loses that time. This can't be undone.", {
          n: draft,
          d: saved - draft,
        });

  const submit = async () => {
    if (!valid) return;
    setSaving(true);
    try {
      await actions.saveSettings({ log_retention_days: draft });
      setText(null);
    } catch {
      /* the store shows why; keep the choice to try again */
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <SettingsLabel>{t("History data")}</SettingsLabel>
      <SettingsCard>
        <div style={{ minHeight: 68, display: "flex", alignItems: "center", gap: 12, borderBottom: DIVIDER }}>
          <div style={{ flex: 1 }}>
            <div style={ROW_TITLE}>{t("Save thermostat messages")}</div>
            <div style={ROW_SUB}>{t("Room, target and boiler readings. Needed for History.")}</div>
          </div>
          <SettingsSwitch
            checked={!!model.log_opentherm}
            label={t("Save thermostat messages")}
            onChange={(on) => actions.saveSettings({ log_opentherm: on }).catch(() => {})}
          />
        </div>
        <div style={{ padding: "12px 0" }}>
          <label
            htmlFor="keep-days"
            style={{ ...ROW_TITLE, display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}
          >
            {t("Keep them for")}
            <span style={{ fontSize: 12, fontWeight: 400, color: MUTED }}>{t("Saved: {value}", { value: daysLabel(saved) })}</span>
          </label>
          <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8 }}>
            <input
              id="keep-days"
              type="number"
              min="0"
              max={RETENTION_MAX}
              step="1"
              inputMode="numeric"
              value={text ?? String(saved)}
              aria-invalid={!valid}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && changed && !shrinks && submit()}
              style={{
                width: 92,
                height: 44,
                padding: "0 12px",
                borderRadius: 12,
                border: valid ? "1px solid var(--lD6D9E0, #D6D9E0)" : "2px solid #B42318",
                background: "var(--bF3F4F7, #F3F4F7)",
                fontSize: 15,
                color: "var(--t17181C, #17181C)",
              }}
            />
            <span style={{ fontSize: 14, color: "var(--t3A3F4B, #3A3F4B)" }}>
              {draft === 0 ? t("days (0 = forever)") : t("days")}
            </span>
          </div>
          <div role="group" aria-label={t("Quick choices")} style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
            {RETENTION_CHIPS.map(([days, label]) => {
              const on = valid && draft === days;
              return (
                <button
                  key={days}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setText(days === saved ? null : String(days))}
                  style={{
                    height: 44,
                    padding: "0 14px",
                    borderRadius: 12,
                    fontSize: 13,
                    fontWeight: 500,
                    ...(on
                      ? {
                          border: "2px solid var(--l17181C, #17181C)",
                          background: "var(--bFFFFFF, #FFFFFF)",
                          color: "var(--t17181C, #17181C)",
                        }
                      : { border: "1px solid var(--lD6D9E0, #D6D9E0)", background: "transparent", color: "var(--t3A3F4B, #3A3F4B)" }),
                  }}
                >
                  {t(label)}
                </button>
              );
            })}
          </div>
        </div>
        {changed ? (
          <div style={{ padding: "0 0 14px" }}>
            {shrinks ? (
              <p
                role="alert"
                style={{
                  margin: "0 0 10px",
                  padding: "10px 12px",
                  borderRadius: 12,
                  background: "var(--bFDE7E7, #FDE7E7)",
                  color: "var(--t8A1C1C, #8A1C1C)",
                  fontSize: 13,
                  lineHeight: 1.45,
                }}
              >
                {warning}
              </p>
            ) : null}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
              <button type="button" disabled={saving} onClick={() => setText(null)} style={{ ...quietButton, fontWeight: 500 }}>
                {t("Cancel")}
              </button>
              <button
                type="button"
                disabled={saving || !valid}
                onClick={submit}
                style={{
                  height: 44,
                  borderRadius: 12,
                  border: "none",
                  fontSize: 14,
                  fontWeight: 600,
                  color: "#FFFFFF",
                  background: shrinks ? "#B42318" : "var(--b17181C, #17181C)",
                }}
              >
                {saving ? t("Saving…") : shrinks ? t("Delete and save") : t("Save")}
              </button>
            </div>
          </div>
        ) : null}
      </SettingsCard>
    </>
  );
}

// ── boiler connection ──

function BoilerConnection() {
  const { model } = useStore();
  const live = model.live || {};
  let title;
  let sub;
  switch (live.boiler_mode) {
    case "opentherm":
      title = t("OpenTherm, working");
      sub = t("Live boiler readings");
      break;
    case "onoff":
      title = t("On/off control");
      sub = t("No boiler readings · restart to look for OpenTherm");
      break;
    case "lost": {
      title = t("OpenTherm lost");
      // otime: seconds since the boiler last answered, as of the last check-in.
      const since = live.last_seen && live.otime != null ? live.last_seen - live.otime : null;
      sub = since
        ? t("Not heard from the boiler since {time}", { time: hhmm(localFromEpoch(since, model.location?.timezone)) })
        : t("Not heard from the boiler for a while");
      break;
    }
    default:
      title = t("Looking for the boiler");
      sub = t("Checking whether the boiler talks OpenTherm");
  }
  return (
    <>
      <SettingsLabel>{t("Boiler connection")}</SettingsLabel>
      <SettingsLinkCard href="#/boiler" title={title} sub={sub} />
    </>
  );
}

// ── firmware ──

function Firmware() {
  const { model, actions, toast } = useStore();
  const hw = HARDWARE.includes(model.hw) ? model.hw : null;
  const image = hw ? FIRMWARE_IMAGES[hw] : null;
  const patched = image && model.fw === image + PATCHED_MINOR;

  const savedHost = model.host || "";
  const savedPort = model.port != null ? String(model.port) : "";
  const [host, setHost] = useState(null); // null: the saved value
  const [port, setPort] = useState(null);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(null);

  const hostValue = (host ?? savedHost).trim();
  const portValue = (port ?? savedPort).trim();
  const hostOk = hostValue.length >= 1 && hostValue.length <= 17;
  const portNumber = /^\d+$/.test(portValue) ? parseInt(portValue, 10) : NaN;
  const portOk = portNumber >= 1 && portNumber <= 65535;
  const addressChanged = hostValue !== savedHost || portValue !== savedPort;

  const saveAddress = async () => {
    const patch = {};
    if (hostValue !== savedHost) patch.host = hostValue;
    if (portNumber !== model.port) patch.port = portNumber;
    setSaving(true);
    try {
      if (Object.keys(patch).length) await actions.saveSettings(patch);
      setHost(null);
      setPort(null);
    } catch {
      /* the store shows why */
    } finally {
      setSaving(false);
    }
  };

  const download = async (revision) => {
    setDownloading(revision);
    try {
      await downloadFirmware(revision);
    } catch {
      toast(t("Couldn't download the firmware. Try again."), "error");
    } finally {
      setDownloading(null);
    }
  };

  const fieldLabel = { display: "block", fontSize: 12, color: MUTED };
  const field = (ok) => ({
    marginTop: 6,
    display: "block",
    width: "100%",
    height: 46,
    padding: "0 12px",
    borderRadius: 12,
    border: ok ? "1px solid var(--lD6D9E0, #D6D9E0)" : "2px solid #B42318",
    background: "var(--bF3F4F7, #F3F4F7)",
    fontSize: 15,
    color: "var(--t17181C, #17181C)",
  });
  const infoRow = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, borderBottom: DIVIDER };
  const hwButtons = HARDWARE.filter((n) => n !== hw).map((n) => (
    <button
      key={n}
      type="button"
      disabled={downloading !== null}
      onClick={() => download(n)}
      style={{ ...quietButton, fontSize: 13, fontWeight: 400 }}
    >
      {downloading === n ? "…" : t("HW {n}", { n })}
    </button>
  ));

  return (
    <>
      <SettingsLabel>{t("Firmware")}</SettingsLabel>
      <SettingsCard style={{ padding: "4px 16px 14px", fontSize: 14 }}>
        <div style={{ ...infoRow, height: 44 }}>
          <span style={{ color: MUTED }}>{t("Hardware")}</span>
          <span style={{ fontWeight: 500 }}>{hw ? t("version {n}", { n: hw }) : "—"}</span>
        </div>
        <div style={{ ...infoRow, minHeight: 52 }}>
          <span style={{ color: MUTED }}>{t("Firmware")}</span>
          <span style={{ textAlign: "right", fontWeight: 500 }}>
            {model.fw || "—"}
            {patched ? (
              <span style={{ display: "block", fontSize: 11, fontWeight: 400, color: MUTED }}>
                {t("{image}, patched by this server", { image })}
              </span>
            ) : null}
          </span>
        </div>
        <div style={{ ...infoRow, height: 44 }}>
          <span style={{ color: MUTED }}>{t("Server")}</span>
          <span style={{ fontWeight: 500 }}>{model.server_version ? t("version {n}", { n: model.server_version }) : "—"}</span>
        </div>
        <p style={{ margin: "12px 0 0", fontSize: 12, lineHeight: 1.45, color: MUTED }}>
          {t("A download is made for your hardware and has this server's address written in, so a flashed thermostat finds its way back.")}
        </p>
        <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
          <label style={fieldLabel}>
            {t("Server address")}
            <input
              type="text"
              maxLength={17}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={host ?? savedHost}
              aria-invalid={!hostOk}
              onChange={(e) => setHost(e.target.value)}
              style={field(hostOk)}
            />
          </label>
          <label style={fieldLabel}>
            {t("Port (1–65535)")}
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              value={port ?? savedPort}
              aria-invalid={!portOk}
              onChange={(e) => setPort(e.target.value)}
              style={field(portOk)}
            />
          </label>
        </div>
        <button
          type="button"
          disabled={!addressChanged || !hostOk || !portOk || saving}
          onClick={saveAddress}
          style={{ ...quietButton, marginTop: 8, width: "100%" }}
        >
          {saving ? t("Saving…") : t("Save address")}
        </button>
        {addressChanged ? (
          <p className="ts-note" style={{ marginTop: 8 }}>
            {t("Save the address first: a download uses the saved one.")}
          </p>
        ) : null}
        {hw ? (
          <>
            <button
              type="button"
              className="ts-btn block"
              style={{ marginTop: 10 }}
              disabled={downloading !== null}
              onClick={() => download(hw)}
            >
              {downloading === hw ? t("Preparing the download…") : t("Download firmware for hardware {n}", { n: hw })}
            </button>
            <details style={{ marginTop: 8 }}>
              <summary
                style={{
                  minHeight: 44,
                  display: "flex",
                  alignItems: "center",
                  fontSize: 13,
                  fontWeight: 600,
                  color: "var(--tC2410C, #C2410C)",
                  cursor: "pointer",
                }}
              >
                {t("Other hardware versions")}
              </summary>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }}>{hwButtons}</div>
            </details>
          </>
        ) : (
          <>
            {/* Hardware not reported yet: offer every version. */}
            <div style={{ margin: "12px 0 6px", fontSize: 13, fontWeight: 600 }}>{t("Download firmware for hardware")}</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 6 }}>{hwButtons}</div>
          </>
        )}
      </SettingsCard>
    </>
  );
}
