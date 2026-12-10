// REST calls of the v3 app.
//
// Thermostat changes use the same endpoints as v2 and Home Assistant
// (/thermostat/<id>, .../pause, .../unpause). Settings use the session-auth
// /ui/v2/api/settings. Everything new lives under /ui/v3/api.
//
// Units: the server stores tenths of a degree. PUT /thermostat takes
// target_temperature and pause_setpoint in degrees C, but
// predefined_temperatures in tenths (as stored).

const BOOT = (typeof window !== "undefined" && window.__INITIAL_STATE__) || null;
export const DEVICE_ID = (typeof window !== "undefined" && window.__DEVICE_ID__) || null;
export const INITIAL_MODEL = BOOT;

export class ApiError extends Error {
  constructor(status, message) {
    super(message || `HTTP ${status}`);
    this.status = status;
  }
}

async function send(url, options = {}) {
  let res;
  try {
    res = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(options.headers || {}),
      },
    });
  } catch (e) {
    throw new ApiError(0, "No connection to the server");
  }
  if (res.redirected && res.url.includes("/login")) {
    window.location.href = "/login?next=/ui/v3";
    throw new ApiError(401, "Signed out");
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    // Flask's abort() answers HTML; keep only a short readable reason.
    const reason = text.includes("<") ? (text.match(/<p>(.*?)<\/p>/) || [])[1] : text;
    throw new ApiError(res.status, (reason || `HTTP ${res.status}`).slice(0, 200));
  }
  const type = res.headers.get("Content-Type") || "";
  return type.includes("application/json") ? res.json() : res.text();
}

const json = (method, body) => ({ method, body: JSON.stringify(body) });

export const api = {
  model: () => send("/ui/v3/api/model"),
  live: () => send("/ui/v3/api/live"),
  history: (range) => send(`/ui/v3/api/history?range=${encodeURIComponent(range)}`),
  moments: () => send("/ui/v3/api/moments"),

  // Partial update of the thermostat: any of target_temperature (C),
  // pause_setpoint (C), pause_dhw, predefined_temperatures (tenths, merged),
  // dhw_programs (whole dict), standard_week (whole list), exceptions (whole list).
  put: (patch) => send(`/thermostat/${DEVICE_ID}`, json("PUT", patch)),
  pause: () => send(`/thermostat/${DEVICE_ID}/pause`, { method: "POST" }),
  unpause: () => send(`/thermostat/${DEVICE_ID}/unpause`, { method: "POST" }),

  // kind: "next" | "hours" | "forever"; hours for "hours"; setpoint in C (optional)
  hold: (body) => send("/ui/v3/api/hold", json("PUT", body)),

  // ta, dim, sl, sd, locale, host, port, log_opentherm, log_retention_days
  settings: (patch) => send("/ui/v2/api/settings", json("PUT", patch)),

  countries: () => send("/ui/v3/api/locations"),
  cities: (country) => send(`/ui/v3/api/locations?country=${encodeURIComponent(country)}`),
  setLocation: (locationId) => send("/ui/v3/api/account", json("PUT", { location_id: locationId })),
};

// The firmware file: a form POST that answers a download.
export async function downloadFirmware(hardwareRevision) {
  const form = new FormData();
  form.append("version", String(hardwareRevision));
  const res = await fetch("/firmware", { method: "POST", body: form, credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, "Firmware download failed");
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") || "";
  const m = cd.match(/filename="?([^"]+)"?/);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = m ? m[1] : `firmware_hw${hardwareRevision}.upd`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
