import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/i18n");

const catalogs = {};
for (const lang of ["es", "fr", "nl"]) {
  catalogs[lang] = JSON.parse(readFileSync(path.join(root, `catalog.${lang}.json`), "utf8"));
}

const UI_KEYS = [
  "desktop.tray.title",
  "desktop.settings.language",
  "desktop.inbox.empty"
];

export function desktopUiString(key, lang = "es") {
  const code = String(lang ?? "es").split("-")[0];
  return catalogs[code]?.[key] ?? catalogs.es[key] ?? key;
}

export function applyDesktopUiLang(document, lang) {
  if (!document) return;
  const title = desktopUiString("desktop.tray.title", lang);
  document.documentElement.lang = lang;
  const input = document.getElementById("quick-input");
  if (input) {
    input.placeholder =
      lang === "fr" ? "Écrivez à Kort…" : lang === "nl" ? "Schrijf naar Kort…" : "Escribe a Kort…";
  }
  return title;
}

export function listDesktopUiKeys() {
  return UI_KEYS;
}