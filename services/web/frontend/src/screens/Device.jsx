// Connection, logging and firmware: settings you rarely need.
import React, { useState } from "react";
import { downloadFirmware } from "../api.js";
import { Confirm, Head, Icon, Segmented } from "../components/ui.jsx";
import { t } from "../lib/i18n.js";
import { useStore } from "../store.jsx";
import { Setting } from "./Settings.jsx";

const CONNECTION = { opentherm: "OpenTherm, working", onoff: "On/off control", lost: "OpenTherm lost", detecting: "Looking for the boiler" };
const HARDWARE = [1, 2, 3, 4, 5];

export default function Device() {
  const { model } = useStore();
  const facts = [
    [t("Thermostat ID"), model.hardware_id],
    [t("Hardware"), model.hw || "—"],
    [t("Firmware"), model.fw || "—"],
    [t("Server"), model.server_version || "—"],
    [t("Boiler connection"), t(CONNECTION[model.live?.boiler_mode] || CONNECTION.detecting)],
  ];
  return (
    <div className="stack">
      <Head title={t("Connection, logging and firmware")} back={{ to: "/settings", label: t("Settings") }} />
      <dl className="card" style={{ margin: 0, padding: "4px 16px" }}>
        {facts.map(([name, text]) => (
          <div key={name} className="row between item" style={{ minHeight: 44, fontSize: 14 }}>
            <dt style={{ color: "var(--ink-2)" }}>{name}</dt>
            <dd className="m" style={{ margin: 0, fontSize: 13, textAlign: "right" }}>
              {text}
            </dd>
          </div>
        ))}
      </dl>
      <Logging />
      <Address />
      <Firmware />
      <div className="card" style={{ padding: "2px 16px" }}>
        {[
          ["v3", t("Switch to the v3 design")],
          ["classic", t("Switch to the classic design")],
        ].map(([to, label]) => (
          <a key={to} className="setting" href={`/ui/switch?to=${to}`}>
            <h2>{label}</h2>
            <Icon name="next" size={16} color="var(--ink-3)" />
          </a>
        ))}
      </div>
    </div>
  );
}

function Logging() {
  const { model, actions } = useStore();
  const saved = model.log_retention_days ?? 0; // 0: forever
  const [text, setText] = useState(null); // the box, while it differs
  const [asking, setAsking] = useState(false);

  const days = /^\d{1,4}$/.test((text ?? String(saved)).trim()) ? Number(text ?? saved) : NaN;
  const valid = days >= 0 && days <= 3650;
  // A shorter period deletes messages.
  const deletes = days !== 0 && (saved === 0 || days < saved);
  const save = async () => {
    setAsking(false);
    if (await actions.saveSettings({ log_retention_days: days })) setText(null);
  };

  return (
    <div className="card" style={{ padding: "2px 16px" }}>
      <Setting title={t("Save thermostat messages")} note={t("Room, target and boiler readings. Needed for History.")}>
        <Segmented
          className=""
          label={t("Save thermostat messages")}
          value={!!model.log_opentherm}
          onChange={(on) => actions.saveSettings({ log_opentherm: on })}
          options={[
            { value: true, label: t("On") },
            { value: false, label: t("Off") },
          ]}
        />
      </Setting>
      <form
        className="setting tall"
        onSubmit={(e) => {
          e.preventDefault();
          if (deletes) setAsking(true);
          else save();
        }}
      >
        <label className="field">
          <h2>{t("Keep them for")}</h2>
          <span className="note" style={{ marginTop: 0 }}>
            {t("days (0 = forever)")}
          </span>
          <input type="number" min="0" max="3650" inputMode="numeric" value={text ?? String(saved)} onChange={(e) => setText(e.target.value)} />
        </label>
        {text !== null && days !== saved ? (
          <button type="submit" className="btn primary" disabled={!valid}>
            {t("Save")}
          </button>
        ) : null}
      </form>
      {asking ? (
        <Confirm
          title={t("Delete old messages?")}
          body={t("Deletes every message older than {n} days. This can't be undone.", { n: days })}
          action={t("Delete and save")}
          onClose={() => setAsking(false)}
          onConfirm={save}
        />
      ) : null}
    </div>
  );
}

// Written into the firmware, so a flashed thermostat finds this server.
function Address() {
  const { model, actions } = useStore();
  const [draft, setDraft] = useState({});
  const host = (draft.host ?? model.host ?? "").trim();
  const port = String(draft.port ?? model.port ?? "").trim();
  const patch = {};
  if (host !== (model.host || "")) patch.host = host;
  if (port !== String(model.port ?? "")) patch.port = Number(port);
  const changed = Object.keys(patch).length > 0;
  const valid = host.length >= 1 && host.length <= 17 && /^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535;

  return (
    <form
      className="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await actions.saveSettings(patch)) setDraft({});
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 10 }}>
        <label className="field">
          <span className="lab">{t("Server address")}</span>
          <input
            type="text"
            maxLength={17}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={draft.host ?? model.host ?? ""}
            onChange={(e) => setDraft({ ...draft, host: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="lab">{t("Port")}</span>
          <input type="text" inputMode="numeric" autoComplete="off" value={draft.port ?? model.port ?? ""} onChange={(e) => setDraft({ ...draft, port: e.target.value })} />
        </label>
      </div>
      <p className="note">{t("Written into the firmware below, so a flashed thermostat finds this server.")}</p>
      {changed ? (
        <button type="submit" className="btn primary" disabled={!valid}>
          {t("Save address")}
        </button>
      ) : null}
    </form>
  );
}

function Firmware() {
  const { model, toast } = useStore();
  const [busy, setBusy] = useState(false);
  const own = HARDWARE.includes(model.hw) ? model.hw : null;
  const download = async (hardware) => {
    setBusy(true);
    try {
      await downloadFirmware(hardware);
    } catch {
      toast(t("Couldn't download the firmware. Try again."), { error: true });
    }
    setBusy(false);
  };
  const others = (
    <div className="chips" style={{ marginTop: 4 }}>
      {HARDWARE.filter((n) => n !== own).map((n) => (
        <button key={n} type="button" className="btn" disabled={busy} onClick={() => download(n)}>
          {t("HW {n}", { n })}
        </button>
      ))}
    </div>
  );
  return (
    <section className="card stack">
      <h2 className="h2">{t("Firmware")}</h2>
      {own ? (
        <>
          <button type="button" className="btn" disabled={busy} onClick={() => download(own)} style={{ whiteSpace: "normal" }}>
            {t("Download firmware for hardware {n}", { n: own })}
          </button>
          <details>
            <summary style={{ minHeight: 44, fontSize: 14, lineHeight: "44px", cursor: "pointer" }}>{t("Other hardware versions")}</summary>
            {others}
          </details>
        </>
      ) : (
        others
      )}
    </section>
  );
}
