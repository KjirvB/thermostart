// Settings: the look of the app and the settings of the thermostat itself.
// Each change is saved at once.
import React from "react";
import { Head, Icon, Segmented, Stepper } from "../components/ui.jsx";
import { t } from "../lib/i18n.js";
import { useStore } from "../store.jsx";

export function Setting({ title, note, tall, children }) {
  return (
    <div className={`setting${tall ? " tall" : ""}`}>
      <div>
        <h2>{title}</h2>
        {note ? <p className="note">{note}</p> : null}
      </div>
      {children}
    </div>
  );
}

const More = ({ href, title, note }) => (
  <a className="setting" href={href}>
    <span>
      <h2>{title}</h2>
      {note ? <p className="note">{note}</p> : null}
    </span>
    <Icon name="next" size={16} color="var(--ink-3)" />
  </a>
);

export default function Settings({ look, setLook }) {
  const { model, actions } = useStore();
  const save = actions.saveSettings;
  const choice = (title, options, value, onChange) => (
    <Setting title={title} tall>
      <Segmented label={title} value={value} onChange={onChange} options={options.map(([v, label]) => ({ value: v, label }))} />
    </Setting>
  );
  return (
    <div className="stack">
      <Head eyebrow={t("Thermostat")} title={t("Settings")} />
      <div className="card" style={{ padding: "2px 16px" }}>
        {choice(
          t("Appearance"),
          [
            ["light", t("Light")],
            ["dark", t("Dark")],
            ["system", t("Auto")],
            ["christmas", t("Christmas")],
          ],
          look,
          setLook
        )}
        <Setting title={t("Calibration")} note={t("Correct the measured room temperature")}>
          <Stepper
            value={model.ta || 0}
            min={-25}
            max={25}
            format={(v) => `${v > 0 ? "+" : ""}${(v / 10).toFixed(1)}°`}
            onSave={(ta) => save({ ta })}
            downLabel={t("Correct down half a degree")}
            upLabel={t("Correct up half a degree")}
          />
        </Setting>
        <Setting title={t("Brightness")} note={t("Of the thermostat's display")}>
          <Stepper
            value={model.dim ?? 100}
            min={0}
            max={100}
            step={25}
            format={(v) => `${v}%`}
            onSave={(dim) => save({ dim })}
            downLabel={t("Darker")}
            upLabel={t("Brighter")}
          />
        </Setting>
        {choice(
          t("Status light"),
          [
            [2, t("On")],
            [1, t("Errors only")],
            [0, t("Off")],
          ],
          model.sl ?? 2,
          (sl) => save({ sl })
        )}
        {choice(
          t("Wall display shows"),
          [
            [0, t("Temperature")],
            [1, t("Clock")],
          ],
          model.sd ?? 0,
          (sd) => save({ sd })
        )}
        {choice(
          t("Language"),
          [
            ["en-GB", "EN"],
            ["nl-NL", "NL"],
            ["de-DE", "DE"],
          ],
          model.locale || "en-GB",
          (locale) => save({ locale })
        )}
        <More href="#/settings/place" title={t("Location")} note={model.location?.city || t("Choose a city")} />
        <More href="#/settings/device" title={t("Connection, logging and firmware")} />
      </div>
    </div>
  );
}
