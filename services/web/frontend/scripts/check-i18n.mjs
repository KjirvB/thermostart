// Every text the app shows must be in both dictionaries, with the same {holes}.
// Run: node scripts/check-i18n.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
const files = fs.readdirSync(src, { recursive: true }).filter((f) => /\.jsx?$/.test(f) && !f.includes("i18n"));
const load = async (code) => (await import(pathToFileURL(path.join(src, `lib/i18n-${code}.js`)))).default;

const STRING = `"((?:[^"\\\\]|\\\\.)*)"`;
const keys = new Set();
for (const file of files) {
  const code = fs.readFileSync(path.join(src, file), "utf8");
  for (const m of code.matchAll(new RegExp(`\\bt\\(\\s*${STRING}`, "g"))) keys.add(JSON.parse(`"${m[1]}"`));
  // t(yes ? "A" : "B")
  for (const m of code.matchAll(new RegExp(`\\bt\\([^()"]*\\?\\s*${STRING}\\s*:\\s*${STRING}`, "g"))) {
    keys.add(JSON.parse(`"${m[1]}"`));
    keys.add(JSON.parse(`"${m[2]}"`));
  }
  for (const m of code.matchAll(new RegExp(`\\btc\\(${STRING}, ${STRING}`, "g"))) keys.add(`${m[1]}|${m[2]}`);
}

// Text that reaches t() through a variable.
const format = await import(pathToFileURL(path.join(src, "lib/format.js")));
const { PROGRAMS } = await import(pathToFileURL(path.join(src, "lib/schedule.js")));
const { quickStarts } = await import(pathToFileURL(path.join(src, "lib/agenda.js")));
for (const list of [format.DAY_NAMES, format.DAY_SHORT, format.DAY_ABBR, format.MONTHS, format.MONTHS_SHORT]) list.forEach((k) => keys.add(k));
PROGRAMS.forEach((p) => keys.add(p.name));
quickStarts(Date.now()).forEach((q) => keys.add(q.label).add(q.name));
const boiler = fs.readFileSync(path.join(src, "screens/Boiler.jsx"), "utf8");
for (const m of boiler.matchAll(/^ {2}\[\d+, "([^"]+)"(?:, "([^"]+)")?/gm)) {
  keys.add(m[1]);
  if (m[2] && !m[2].startsWith(" ")) keys.add(m[2]);
}
for (const file of ["screens/Boiler.jsx", "screens/Device.jsx"]) {
  const line = fs.readFileSync(path.join(src, file), "utf8").match(/^const CONNECTION = \{(.*)\};/m)[1];
  for (const m of line.matchAll(/: "([^"]+)"/g)) keys.add(m[1]);
}

const holes = (s) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
let bad = 0;
for (const code of ["nl", "de"]) {
  const dict = await load(code);
  const missing = [...keys].filter((k) => !(k in dict));
  const wrong = [...keys].filter((k) => k in dict && holes(k) !== holes(dict[k]));
  bad += missing.length + wrong.length;
  console.log(`${code}: ${keys.size - missing.length} of ${keys.size} texts`);
  missing.forEach((k) => console.log(`  missing: ${JSON.stringify(k)}`));
  wrong.forEach((k) => console.log(`  holes differ: ${JSON.stringify(k)} -> ${JSON.stringify(dict[k])}`));
}
process.exit(bad ? 1 : 0);
