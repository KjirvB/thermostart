// The look: light, dark, system or christmas. Kept in localStorage under the
// key the sign-in page and templates/v2/index.html read too.
import { useEffect, useState } from "react";

const KEY = "ui.theme";
export const LOOKS = ["light", "dark", "system", "christmas"];

function readPref() {
  try {
    const v = localStorage.getItem(KEY);
    if (LOOKS.includes(v)) return v;
  } catch {
    /* private mode */
  }
  return "system";
}

const darkQuery = () => window.matchMedia("(prefers-color-scheme: dark)");

// [chosen look, setter, look on screen ("light", "dark" or "christmas")]
export function useTheme() {
  const [mode, setMode] = useState(readPref);
  const [systemDark, setSystemDark] = useState(() => darkQuery().matches);
  const shown = mode === "system" ? (systemDark ? "dark" : "light") : mode;

  useEffect(() => {
    const query = darkQuery();
    const on = () => setSystemDark(query.matches);
    query.addEventListener("change", on);
    return () => query.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", shown);
  }, [shown]);

  const choose = (next) => {
    setMode(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* private mode: just for this visit */
    }
  };
  return [mode, choose, shown];
}
