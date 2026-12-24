// Account (#/account): thermostat ID, where the thermostat is (country and
// city, saved without the password), why the password isn't offered, sign out.
// Design: Account.dc.html.
import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { t } from "../../src/lib/i18n.js";
import { useStore } from "../store.jsx";
import { Header, Icon, InfoButton } from "../components/ui.jsx";
import { MUTED, SettingsCard, SettingsLabel } from "../components/SettingsControls.jsx";

export default function Account() {
  const { model } = useStore();
  return (
    <>
      <Header back="/settings" backLabel={t("Settings")} title={t("Account")} />

      <section className="ts-card flush" style={{ fontSize: 14 }}>
        <div style={{ height: 48, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <span style={{ color: MUTED }}>{t("Thermostat ID")}</span>
          <span style={{ fontWeight: 600 }}>{model.hardware_id}</span>
        </div>
      </section>

      <Location />

      <SettingsLabel>{t("Password")}</SettingsLabel>
      <SettingsCard style={{ padding: "4px 4px 4px 16px", display: "flex", alignItems: "center", gap: 12 }}>
        <Icon name="lock" size={20} style={{ color: "var(--ss17181C, #17181C)", flexShrink: 0 }} />
        <p style={{ margin: 0, flex: 1, fontSize: 13, lineHeight: 1.5, color: "var(--t3A3F4B, #3A3F4B)" }}>
          {t("Password can't be changed here")}
        </p>
        <InfoButton title={t("Password")}>
          <p>
            {t(
              "Your password is also the key the thermostat uses to lock its messages to the server. Changing it only here would cut the thermostat off, so the app doesn't offer it."
            )}
          </p>
        </InfoButton>
      </SettingsCard>

      <section style={{ margin: "18px 16px 0" }}>
        <a
          href="/logout"
          style={{
            height: 52,
            borderRadius: 16,
            border: "1px solid var(--lD6D9E0, #D6D9E0)",
            color: "var(--tB42318, #B42318)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 14,
            fontWeight: 600,
            textDecoration: "none",
          }}
        >
          {t("Sign out")}
        </a>
      </section>
    </>
  );
}

// Country and city. The lists are read from the server; saving goes through
// actions.setLocation (no password needed).
function Location() {
  const { model, actions } = useStore();
  const saved = model.location; // {id, country, city, timezone} or null
  const [country, setCountry] = useState(saved?.country || "");
  const [cityId, setCityId] = useState(saved?.id ? String(saved.id) : "");
  const [countries, setCountries] = useState(null); // null while loading
  const [cities, setCities] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState("idle"); // idle | saving | saved | error

  useEffect(() => {
    let current = true;
    api
      .countries()
      .then((r) => current && setCountries(r.countries || []))
      .catch(() => current && setLoadFailed(true));
    return () => {
      current = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (!country) {
      setCities([]);
      return undefined;
    }
    let current = true;
    setCities(null);
    api
      .cities(country)
      .then((r) => current && setCities(r.cities || []))
      .catch(() => current && setLoadFailed(true));
    return () => {
      current = false;
    };
  }, [country, attempt]);

  // Until the lists arrive, show the saved place so the fields aren't empty.
  let countryList = countries || [];
  if (country && !countryList.includes(country)) countryList = [...countryList, country];
  const cityList = cities || (saved && saved.country === country ? [{ id: saved.id, city: saved.city }] : []);

  const changed = cityId !== "" && Number(cityId) !== saved?.id;

  const pickCountry = (value) => {
    setCountry(value);
    setCityId(saved && saved.country === value ? String(saved.id) : "");
    setStatus("idle");
  };
  const pickCity = (value) => {
    setCityId(value);
    setStatus("idle");
  };
  const retry = () => {
    setLoadFailed(false);
    setAttempt((n) => n + 1);
  };
  const save = async () => {
    setStatus("saving");
    try {
      await actions.setLocation(Number(cityId));
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  };

  const select = { marginTop: 6, padding: "0 10px" };

  return (
    <>
      <SettingsLabel>{t("Where the thermostat is")}</SettingsLabel>
      <SettingsCard style={{ padding: "14px 16px" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
          <label className="ts-field">
            {t("Country")}
            <select
              className="ts-select"
              style={select}
              value={country}
              aria-busy={countries === null}
              onChange={(e) => pickCountry(e.target.value)}
            >
              {country === "" ? (
                <option value="" disabled>
                  {t("Choose a country")}
                </option>
              ) : null}
              {countryList.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="ts-field">
            {t("City")}
            <select
              className="ts-select"
              style={select}
              value={cityId}
              aria-busy={country !== "" && cities === null}
              disabled={country === ""}
              onChange={(e) => pickCity(e.target.value)}
            >
              {cityId === "" ? (
                <option value="" disabled>
                  {country !== "" && cities === null ? t("Loading…") : t("Choose a city")}
                </option>
              ) : null}
              {cityList.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.city}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="ts-note">
          {t("Sets the clock and outside temperature")}
        </p>
        {loadFailed ? (
          <div className="ts-alert" role="alert">
            {t("Couldn't load the list of places. Check your connection and try again.")}
            <button
              type="button"
              onClick={retry}
              style={{
                display: "block",
                marginTop: 6,
                minHeight: 44,
                padding: 0,
                border: "none",
                background: "transparent",
                fontSize: 13,
                fontWeight: 600,
                color: "inherit",
                textDecoration: "underline",
              }}
            >
              {t("Try again")}
            </button>
          </div>
        ) : null}
        {status === "error" ? (
          <p className="ts-alert" role="alert">
            {t("Couldn't save the location. Check your connection and try again.")}
          </p>
        ) : null}
        {status === "saved" ? (
          <p className="ts-alert ok" role="status">
            {t("Location saved: {city}.", { city: saved?.city || "" })}
          </p>
        ) : null}
        <button
          type="button"
          className="ts-btn block"
          style={{ marginTop: 12 }}
          disabled={!changed || status === "saving"}
          onClick={save}
        >
          {status === "saving" ? t("Saving…") : t("Save location")}
        </button>
      </SettingsCard>
    </>
  );
}
