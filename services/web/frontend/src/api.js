// REST calls. Thermostat changes use the endpoints Home Assistant uses too
// (/thermostat/<id>, .../pause, .../unpause); the rest is under /ui/v2/api
// (thermostart/ui/routes.py and app_api.py).
//
// Units: the server stores tenths of a degree. PUT /thermostat takes
// target_temperature and pause_setpoint in degrees C, but
// predefined_temperatures in tenths (as stored).

export const INITIAL_MODEL = window.__INITIAL_STATE__ || null;
const DEVICE_ID = window.__DEVICE_ID__ || null;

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
      headers: { "Content-Type": "application/json", Accept: "application/json" },
    });
  } catch {
    throw new ApiError(0, "No connection to the server");
  }
  if (res.redirected && new URL(res.url).pathname.startsWith("/login")) {
    window.location.href = "/login?next=/ui/v2";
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
  model: () => send("/ui/v2/api/model"),
  live: () => send("/ui/v2/api/live"),
  history: (range) => send(`/ui/v2/api/history?range=${encodeURIComponent(range)}`),
  moments: () => send("/ui/v2/api/moments"),

  // Any of target_temperature, pause_setpoint, pause_dhw,
  // predefined_temperatures (merged), dhw_programs, standard_week, exceptions
  // (the last three replace the whole value).
  put: (patch) => send(`/thermostat/${DEVICE_ID}`, json("PUT", patch)),
  pause: () => send(`/thermostat/${DEVICE_ID}/pause`, { method: "POST" }),
  unpause: () => send(`/thermostat/${DEVICE_ID}/unpause`, { method: "POST" }),

  // ta, dim, sl, sd, locale, host, port, log_opentherm, log_retention_days
  settings: (patch) => send("/ui/v2/api/settings", json("PUT", patch)),

  countries: () => send("/ui/v2/api/locations"),
  cities: (country) => send(`/ui/v2/api/locations?country=${encodeURIComponent(country)}`),
  setLocation: (id) => send("/ui/v2/api/account", json("PUT", { location_id: id })),
};

// The firmware file: a form POST that answers a download.
export async function downloadFirmware(hardware) {
  const form = new FormData();
  form.append("version", String(hardware));
  const res = await fetch("/firmware", { method: "POST", body: form, credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, "Firmware download failed");
  const name = (res.headers.get("Content-Disposition") || "").match(/filename="?([^"]+)"?/);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name ? name[1] : `firmware_hw${hardware}.upd`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
