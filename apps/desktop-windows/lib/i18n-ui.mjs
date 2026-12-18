import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ACTIVE_LANGUAGES } from "../../../src/i18n/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/i18n");

const catalogs = {};
for (const lang of ACTIVE_LANGUAGES) {
  catalogs[lang] = JSON.parse(readFileSync(path.join(root, `catalog.${lang}.json`), "utf8"));
}

const UI_KEYS = [
  "desktop.tray.title",
  "desktop.settings.language",
  "desktop.inbox.empty",
  "desktop.ui.placeholder",
  "desktop.ui.send",
  "desktop.ui.more"
];

export function desktopUiString(key, lang = "es") {
  const code = String(lang ?? "es").split("-")[0];
  return catalogs[code]?.[key] ?? catalogs.es[key] ?? key;
}

export function applyDesktopUiLang(document, lang) {
  if (!document) return desktopUiString("desktop.tray.title", lang);
  const title = desktopUiString("desktop.tray.title", lang);
  document.documentElement.lang = lang;
  const input = document.getElementById("quick-input");
  if (input) {
    input.placeholder = desktopUiString("desktop.ui.placeholder", lang);
  }
  const submitBtn = document.querySelector("#quick-form button[type='submit']");
  if (submitBtn) {
    submitBtn.setAttribute("aria-label", desktopUiString("desktop.ui.send", lang));
  }
  const bubbleExpand = document.getElementById("bubble-expand");
  if (bubbleExpand) {
    bubbleExpand.textContent = desktopUiString("desktop.ui.more", lang);
    bubbleExpand.setAttribute("aria-label", desktopUiString("desktop.ui.more", lang));
  }
  return title;
}

export function listDesktopUiKeys() {
  return UI_KEYS;
}

export function trayLanguageLabels() {
  return [
    { code: "es", label: "Español" },
    { code: "en", label: "English" },
    { code: "fr", label: "Français" },
    { code: "nl", label: "Nederlands" }
  ];
}