// App text. Write every visible string as t("English text") or
// t("Warm by {time}", { time }); the English text is the key. The Dutch
// dictionary (i18n-nl.js) maps those keys; a missing key shows the English.
// The app follows the thermostat's language setting (device locale).
import NL from "./i18n-nl.js";

const DICTS = { nl: NL };
let lang = "en";

// v2 adds German; v3 has Dutch and English only.
export function addLanguage(code, dictionary) {
  DICTS[code] = dictionary;
}

export function langFromLocale(locale) {
  const short = String(locale || "en").slice(0, 2).toLowerCase();
  return DICTS[short] ? short : "en";
}

export function setLang(next) {
  lang = DICTS[next] ? next : "en";
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}

export function getLang() {
  return lang;
}

// The same English word with another meaning in another language: the
// dictionary key is "context|text" (e.g. "screen|Home": "Start", while the
// program "Home" is "Thuis"). Falls back to t(text).
export function tc(context, text, vars) {
  const key = `${context}|${text}`;
  if (DICTS[lang] && DICTS[lang][key]) return t(key, vars);
  return t(text, vars);
}

export function t(text, vars) {
  let s = (DICTS[lang] && DICTS[lang][text]) || text;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
  return s;
}
