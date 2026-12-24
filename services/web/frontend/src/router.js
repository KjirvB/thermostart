// Hash routes: "#/schedule?day=3" -> { path: "/schedule", query: { day: "3" } }.
import { useEffect, useState } from "react";

// Links from before the routes had paths ("#exceptions").
const OLD = { overview: "/", schedule: "/schedule", exceptions: "/agenda", boiler: "/boiler", settings: "/settings" };

function read() {
  let hash = window.location.hash.slice(1);
  if (!hash.startsWith("/")) hash = OLD[hash] || "/";
  const [path, search] = hash.split("?");
  return { path, query: Object.fromEntries(new URLSearchParams(search || "")) };
}

export function useRoute() {
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export const navigate = (to) => {
  window.location.hash = `#${to}`;
};

// Go somewhere without a step in the browser's history (closing a sheet).
export const replace = (to) => window.location.replace(`#${to}`);
