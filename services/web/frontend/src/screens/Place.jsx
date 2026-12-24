// Where the thermostat is: sets its clock and the outside temperature.
import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { Head } from "../components/ui.jsx";
import { t } from "../lib/i18n.js";
import { useStore } from "../store.jsx";

export default function Place() {
  const { model, actions, toast } = useStore();
  const saved = model.location; // { id, country, city, timezone } or null
  const [country, setCountry] = useState(saved?.country || "");
  const [city, setCity] = useState(saved ? String(saved.id) : "");
  const [countries, setCountries] = useState(null); // null while loading
  const [cities, setCities] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    api.countries().then(
      (r) => current && setCountries(r.countries),
      () => current && setFailed(true)
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  useEffect(() => {
    let current = true;
    setCities(null);
    if (country) {
      api.cities(country).then(
        (r) => current && setCities(r.cities),
        () => current && setFailed(true)
      );
    }
    return () => {
      current = false;
    };
  }, [country, attempt]);

  const home = saved && saved.country === country;
  const countryList = countries || (country ? [country] : []);
  const cityList = cities || (home ? [saved] : []);
  const changed = city !== "" && Number(city) !== saved?.id;

  const save = async () => {
    setSaving(true);
    if (await actions.saveLocation(Number(city))) toast(t("Location saved."));
    setSaving(false);
  };

  return (
    <div className="stack">
      <Head title={t("Location")} back={{ to: "/settings", label: t("Settings") }} />
      <div className="card stack">
        <p className="note">{t("Sets the clock and outside temperature")}</p>
        <label className="field">
          <span className="lab">{t("Country")}</span>
          <select
            value={country}
            onChange={(e) => {
              setCountry(e.target.value);
              setCity(saved?.country === e.target.value ? String(saved.id) : "");
            }}
          >
            <option value="" disabled>
              {t("Choose a country")}
            </option>
            {countryList.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="lab">{t("City")}</span>
          <select value={city} disabled={!country} onChange={(e) => setCity(e.target.value)}>
            <option value="" disabled>
              {country && !cities && !failed ? t("Loading…") : t("Choose a city")}
            </option>
            {cityList.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.city}
              </option>
            ))}
          </select>
        </label>
        {failed ? (
          <p className="alert bad" role="alert">
            {t("Couldn't load the list of places. Check your connection and try again.")}{" "}
            <button
              type="button"
              className="link"
              onClick={() => {
                setFailed(false);
                setAttempt(attempt + 1);
              }}
            >
              {t("Try again")}
            </button>
          </p>
        ) : null}
        <button type="button" className="btn primary" disabled={!changed || saving} onClick={save}>
          {saving ? t("Saving…") : t("Save")}
        </button>
      </div>
    </div>
  );
}
