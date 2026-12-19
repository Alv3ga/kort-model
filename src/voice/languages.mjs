import {
  ADDITIONAL_VOICE_LOCALES,
  PRIMARY_VOICE_LOCALE,
  SUPPORTED_VOICE_LOCALES
} from "./constants.mjs";

const WHISPER_LANG = Object.freeze({
  "es-ES": "es",
  "fr-FR": "fr",
  "en-US": "en"
});

/**
 * Normaliza un locale de voz. es-ES es el principal; fr-FR y en-US son capacidades adicionales.
 * Cualquier otro valor se rechaza (fail-closed).
 */
export function resolveVoiceLocale(input) {
  if (input === undefined || input === null || input === "") {
    return PRIMARY_VOICE_LOCALE;
  }
  const raw = String(input).trim();
  const exact = SUPPORTED_VOICE_LOCALES.find((locale) => locale.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;

  const short = raw.toLowerCase().split("-")[0];
  if (short === "es") return "es-ES";
  if (short === "fr") return "fr-FR";
  if (short === "en") return "en-US";

  const err = new Error(`Locale de voz no soportado (fail-closed): ${raw}`);
  err.code = "VOICE_LOCALE_UNSUPPORTED";
  throw err;
}

export function whisperLanguageForLocale(locale) {
  const resolved = resolveVoiceLocale(locale);
  return WHISPER_LANG[resolved];
}

export function getVoiceLanguageCapabilities() {
  return {
    primary: PRIMARY_VOICE_LOCALE,
    additional: [...ADDITIONAL_VOICE_LOCALES],
    supported: [...SUPPORTED_VOICE_LOCALES]
  };
}
