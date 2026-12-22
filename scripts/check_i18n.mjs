// Every text the app shows must exist in English and in all other languages.
// Run with: npm run check:i18n
import { readdirSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const DIR = "src/i18n/";
const read = file => {
  const text = readFileSync(DIR + file, "utf8");
  return runInNewContext(`(${text.slice(text.indexOf("= {") + 2, text.lastIndexOf("};") + 1)})`);
};
const walk = dir => readdirSync(dir, { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);

const source = walk("src").filter(f => /\.tsx?$/.test(f) && !f.startsWith("src/i18n/"))
  .map(f => readFileSync(f, "utf8")).join("\n");
const english = read("en.ts");
const problems = [];

// A key ending in _ is the start of a composed one, such as t("style_" + name).
const used = new Set([...source.matchAll(/\bt\(\s*["'`]([a-z0-9_]+)["'`]/g)].map(m => m[1]));
for (const key of used) if (!key.endsWith("_") && !(key in english)) problems.push(`${key}: used in the app but has no English text`);

// Keys also reach t() through variables, so any key written in quotes counts as shown.
const quoted = new Set([...source.matchAll(/["'`]([a-z0-9_]+)["'`]/g)].map(m => m[1]));
const shown = Object.keys(english).filter(k => quoted.has(k) || /^(style|corner)_/.test(k));
const placeholders = text => [...text.matchAll(/\{\w+\}/g)].map(m => m[0]).sort().join();

const files = readdirSync(DIR).filter(f => f !== "en.ts");
for (const file of files) {
  const strings = read(file);
  for (const key of shown) {
    if (!strings[key]) problems.push(`${file}: ${key} is not translated`);
    else if (placeholders(strings[key]) !== placeholders(english[key])) problems.push(`${file}: ${key} has different placeholders`);
  }
}

// The quick search must be able to find every setting.
const settings = [...readFileSync("src/pages/Settings.tsx", "utf8").matchAll(/<SettingRow label=\{t\("(\w+)"\)\}/g)].map(m => m[1]);
const index = readFileSync("src/data/settingsIndex.ts", "utf8");
for (const key of settings) if (!index.includes(`"${key}"`)) problems.push(`${key}: missing in src/data/settingsIndex.ts`);
for (const [, key] of index.matchAll(/"(\w+)"/g)) if (!english[`${key}_desc`]) problems.push(`${key}_desc: has no English text`);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`${shown.length} texts are complete in ${files.length + 1} languages.`);
