// Boiler: what the boiler reports, adapted to the boiler (Boiler.dc.html and
// the Capabilities board). live.boiler_mode picks the variant:
// "opentherm" readings, "detecting", "lost", or "onoff" (no readings; the
// Boiler tab is hidden then and this page is reached from Settings).
// Read-only.
import React, { useEffect, useRef, useState } from "react";
import { t } from "../../src/lib/i18n.js";
import { useStore } from "../store.jsx";
import { hhmm } from "../../src/lib/format.js";
import { localNow } from "../../src/lib/schedule.js";
import {
  BoilerDetails,
  BoilerFault,
  BoilerMissing,
  BoilerNotice,
  BoilerNoticeText,
  BoilerPressure,
  BoilerStatus,
  BoilerTiles,
  BoilerWater,
  capability,
} from "../components/BoilerCards.jsx";

const MODES = ["opentherm", "lost", "detecting", "onoff"];
// IDs behind the cards: while all are "unknown" (fewer than ~20 polls since
// the server started), the page explains why it is nearly empty.
const CARD_IDS = [1, 17, 18, 19, 25, 26, 27, 28, 56];

// The thermostat-clock time a value changed while this page was open, or
// null (the server sends no "since" times).
function useChangedAt(value, timeZone) {
  const prev = useRef(value);
  const [at, setAt] = useState(null);
  useEffect(() => {
    if (prev.current === value) return;
    const known = prev.current !== null && prev.current !== undefined && value !== null && value !== undefined;
    setAt(known ? localNow(timeZone) : null);
    prev.current = value;
  }, [value, timeZone]);
  return at;
}

function LiveChip({ mode, online }) {
  let label;
  let dot;
  if (!online) [label, dot] = [t("Offline"), "#8B919C"];
  else if (mode === "opentherm") [label, dot] = [t("Live"), "#1F9D6B"];
  else if (mode === "detecting") [label, dot] = [t("Detecting…"), "#F2C230"];
  else if (mode === "lost") [label, dot] = [t("No boiler data"), "#B42318"];
  else [label, dot] = [t("No boiler data"), "#8B919C"];
  return (
    <div
      style={{
        height: 32,
        padding: "0 12px",
        borderRadius: 16,
        background: "var(--bFFFFFF, #FFFFFF)",
        display: "flex",
        alignItems: "center",
        gap: 6,
        fontSize: 12,
        color: "var(--t3A3F4B, #3A3F4B)",
        flexShrink: 0,
      }}
    >
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "50%", background: dot }} />
      {label}
    </div>
  );
}

function BoilerHeader({ mode, online }) {
  const connection = { opentherm: "OpenTherm", lost: "OpenTherm lost", detecting: "Connecting" }[mode];
  return (
    <header className="ts-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
      <div style={{ minWidth: 0 }}>
        {mode === "onoff" ? (
          <a className="ts-back" href="#/settings" style={{ minHeight: 44, margin: "-10px 0" }}>
            ← {t("Settings")}
          </a>
        ) : (
          <div style={{ fontSize: 13, color: "var(--t5E6472, #5E6472)" }}>{t(connection)}</div>
        )}
        <h1 className="ts-h1" style={{ marginTop: 2 }}>
          {t("Boiler")}
        </h1>
      </div>
      <LiveChip mode={mode} online={online} />
    </header>
  );
}

function OnOff({ hv, since }) {
  const known = hv === 0 || hv === 1;
  let answer = "";
  if (known && hv === 1) answer = since ? t("Yes, since {time}", { time: hhmm(since) }) : t("Yes");
  else if (known) answer = since ? t("No, since {time}", { time: hhmm(since) }) : t("No");
  return (
    <>
      <BoilerNotice
        title={t("On/off control")}
        info={
          <>
            <p>{t("Your thermostat switches the boiler on and off, without OpenTherm. Heating follows your schedule, but the boiler sends no readings.")}</p>
            <p>{t("Does your boiler talk OpenTherm? Restart the thermostat: it only looks for OpenTherm in the first minute after starting.")}</p>
          </>
        }
      >
        <BoilerNoticeText>{t("No OpenTherm, so no readings.")}</BoilerNoticeText>
      </BoilerNotice>
      {known ? (
        <section style={{ margin: "12px 16px 0", padding: "14px 16px", background: "var(--bFFFFFF, #FFFFFF)", borderRadius: 20 }}>
          <h2 style={{ margin: 0, fontSize: 12, fontWeight: 400, color: "var(--t5E6472, #5E6472)" }}>{t("Heating switched on")}</h2>
          <div style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 700, marginTop: 2 }}>{answer}</div>
          <div style={{ fontSize: 12, color: "var(--t3A3F4B, #3A3F4B)", marginTop: 2 }}>{t("From the thermostat's boiler output")}</div>
        </section>
      ) : null}
    </>
  );
}

export default function Boiler() {
  const { model } = useStore();
  const live = model.live || {};
  const mode = MODES.includes(live.boiler_mode) ? live.boiler_mode : "detecting";
  const timeZone = model.location?.timezone;
  const online = live.online === true;
  const hvSince = useChangedAt(mode === "onoff" ? live.hv : null, timeZone);
  const lostSince = useChangedAt(mode === "lost", timeZone);

  return (
    <>
      <BoilerHeader mode={mode} online={online} />

      {live.online === false ? (
        <p className="ts-alert warn" style={{ margin: "14px 16px 0" }}>
          {t("Offline. Showing the last readings.")}
        </p>
      ) : null}

      {mode === "opentherm" ? (
        <>
          <BoilerStatus model={model} />
          <BoilerFault model={model} />
          {CARD_IDS.every((id) => capability(model, id) === "unknown") ? (
            <p className="ts-alert info" style={{ margin: "12px 16px 0" }}>
              {t("Readings appear in about two minutes.")}
            </p>
          ) : null}
          <BoilerWater model={model} />
          <BoilerPressure model={model} />
          <BoilerTiles model={model} />
          <BoilerMissing model={model} />
          <BoilerDetails model={model} />
        </>
      ) : null}

      {mode === "detecting" ? (
        <BoilerNotice
          title={t("Looking for the boiler")}
          info={
            <p>{t("The thermostat is checking whether the boiler talks OpenTherm. That takes about a minute after it starts; this page fills in once it knows.")}</p>
          }
        >
          <BoilerNoticeText>{t("Takes about a minute.")}</BoilerNoticeText>
        </BoilerNotice>
      ) : null}

      {mode === "lost" ? (
        <BoilerNotice
          title={t("Lost contact with the boiler")}
          tone="red"
          info={
            <>
              <p>{t("The thermostat keeps trying to reconnect. Meanwhile, the boiler's own display shows what it does.")}</p>
              <p>{t("If it doesn't come back, check the wires between thermostat and boiler.")}</p>
            </>
          }
        >
          <BoilerNoticeText>
            {lostSince ? t("Since {time} · reconnecting…", { time: hhmm(lostSince) }) : t("Reconnecting…")}
          </BoilerNoticeText>
        </BoilerNotice>
      ) : null}

      {mode === "onoff" ? <OnOff hv={live.hv} since={hvSince} /> : null}
    </>
  );
}
