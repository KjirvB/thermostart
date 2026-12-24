// History: the chart larger, with averages and what is worth knowing.
import React, { useState } from "react";
import { Chart, Legend, RangePicker, useHistory } from "../components/Chart.jsx";
import { Head } from "../components/ui.jsx";
import { degC } from "../lib/format.js";
import { bucketTime } from "../lib/history.js";
import { t, tc } from "../lib/i18n.js";
import { localFromEpoch } from "../lib/schedule.js";
import { useStore } from "../store.jsx";

export default function History() {
  const { model } = useStore();
  const [range, setRange] = useState("24h");
  const history = useHistory(range);
  const { state, series, summary, headline, rows } = history;
  // 24h has the exact moments; the longer periods show the bucket.
  const cool = history.cool || summary?.coolest;
  const warm = history.warm || summary?.warmest;
  const when = (p) => bucketTime(series.range, localFromEpoch(p.t ?? p.t0, model.location?.timezone));

  return (
    <div className="stack">
      <Head title={t("History")} back={{ to: "/", label: tc("screen", "Home") }} />
      <RangePicker value={range} onChange={setRange} className="wide m" />
      {state === "chart" ? (
        <p className="d" style={{ padding: "6px 0", fontSize: 21, lineHeight: 1.3, textWrap: "pretty" }}>
          {headline}
        </p>
      ) : null}
      <div className="card">
        <Chart history={history} height={220} />
        {state === "chart" ? <Legend /> : null}
      </div>
      {state === "chart" ? (
        <>
          <div className="card stats">
            {[
              [t("Average"), degC(summary.avgRoom), t("room")],
              [t("Coolest"), degC(cool.room), when(cool)],
              [t("Warmest"), degC(warm.room), when(warm)],
            ].map(([label, value, note]) => (
              <div key={label}>
                <h2 className="lab" style={{ letterSpacing: "0.04em" }}>
                  {label}
                </h2>
                <p className="d" style={{ marginTop: 4, fontSize: 24 }}>
                  {value}
                </p>
                <p className="m" style={{ marginTop: 2, fontSize: 11, color: "var(--ink-2)" }}>
                  {note}
                </p>
              </div>
            ))}
          </div>
          {rows.length ? (
            <section>
              <h2 className="h2" style={{ marginBottom: 8 }}>
                {t("Worth knowing")}
              </h2>
              <div className="card list">
                {rows.map((r, i) => (
                  <div key={i} className="row item" style={{ minHeight: 50, padding: "8px 0" }}>
                    {r.when ? (
                      <span className="m" style={{ width: 56, flexShrink: 0, fontSize: 12, fontWeight: 500 }}>
                        {r.when}
                      </span>
                    ) : null}
                    <span style={{ fontSize: 14, lineHeight: 1.4, color: "var(--ink-1)" }}>{r.text}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
