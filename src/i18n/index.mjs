import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

export const ACTIVE_LANGUAGES = Object.freeze(["es", "en", "fr", "nl"]);
export const PLUGGABLE_LANGUAGES = Object.freeze(["it", "de", "pt"]);

const catalogs = {};
for (const lang of [...ACTIVE_LANGUAGES, ...PLUGGABLE_LANGUAGES]) {
  const file = path.join(root, `catalog.${lang}.json`);
  try {
    catalogs[lang] = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT" && PLUGGABLE_LANGUAGES.includes(lang)) {
      catalogs[lang] = null;
      continue;
    }
    if (error?.code === "ENOENT") throw new Error(`Falta catálogo i18n: ${lang}`);
    throw error;
  }
}

const tones = {};
for (const lang of ACTIVE_LANGUAGES) {
  tones[lang] = JSON.parse(readFileSync(path.join(root, `tone.${lang}.json`), "utf8"));
}

const glossary = JSON.parse(readFileSync(path.join(root, "finance-glossary.json"), "utf8"));

export function resolveLanguage(input) {
  const lang = String(input ?? "es").toLowerCase().split("-")[0];
  if (ACTIVE_LANGUAGES.includes(lang)) return lang;
  if (PLUGGABLE_LANGUAGES.includes(lang)) return lang;
  return "es";
}

export function resolveLocale(locale, language) {
  if (locale && typeof locale === "string") return locale;
  const lang = resolveLanguage(language);
  const defaults = {
    es: "es-ES",
    en: "en-GB",
    fr: "fr-FR",
    nl: "nl-NL",
    it: "it-IT",
    de: "de-DE",
    pt: "pt-PT"
  };
  return defaults[lang] ?? "es-ES";
}

export function t(key, lang = "es", params = {}) {
  const language = resolveLanguage(lang);
  const catalog = catalogs[language] ?? catalogs.es;
  let text = catalog[key] ?? catalogs.es[key] ?? key;
  for (const [name, value] of Object.entries(params)) {
    text = text.replace(new RegExp(`\\{${name}\\}`, "g"), String(value));
  }
  return text;
}

export function toneForDomain(lang, domain) {
  const language = resolveLanguage(lang);
  const tone = tones[language] ?? tones.es;
  return tone.domains?.[domain] ?? {
    formality: tone.defaultFormality,
    style: "neutral"
  };
}

export function financeGlossary(locale) {
  const entry = glossary[locale];
  if (!entry) {
    return { abstain: true, message: glossary["es-ES"].abstain };
  }
  const { abstain: abstainMessage, ...labels } = entry;
  return { abstain: false, message: abstainMessage, ...labels };
}

/** Verifica paridad de claves entre idiomas activos (para CI). */
export function verifyCatalogIntegrity() {
  const baseKeys = new Set(Object.keys(catalogs.es));
  const problems = [];
  for (const lang of ACTIVE_LANGUAGES) {
    const keys = new Set(Object.keys(catalogs[lang]));
    for (const key of baseKeys) {
      if (!keys.has(key)) problems.push({ lang, type: "missing", key });
    }
    for (const key of keys) {
      if (!baseKeys.has(key)) problems.push({ lang, type: "orphan", key });
    }
  }
  for (const lang of PLUGGABLE_LANGUAGES) {
    if (catalogs[lang] !== null) {
      problems.push({ lang, type: "unexpected_catalog", key: "*" });
    }
  }
  return problems;
}