/** Tipos epistémicos del perfil longitudinal. */
export const CLAIM_KINDS = Object.freeze(["fact", "hypothesis", "inference"]);

export const ENTRY_STATES = Object.freeze([
  "activo",
  "superseded",
  "en_conflicto",
  "borrado",
  "purga_aplicacion"
]);

export const LIFE_EVENT_TYPES = Object.freeze([
  "cambio_laboral",
  "mudanza",
  "adquisicion_vivienda",
  "nacimiento",
  "cambio_economico",
  "obligacion",
  "objetivo"
]);

export const TOPICS = Object.freeze([
  "trabajo",
  "residencia",
  "vivienda",
  "familia",
  "economia",
  "obligaciones",
  "objetivos"
]);

/** Mismo marcador que la purga verificable de memoria. */
export const LONGITUDINAL_PURGE_REDACTED = "[purga-datos-aplicacion]";

export const STORE_FILE = "perfil-longitudinal.json";
export const STORE_LABEL = "perfil-longitudinal";
export const STORE_LOCK = "perfil-longitudinal";

export const DEFAULT_RETRIEVAL_BUDGET = Object.freeze({
  maxChars: 720,
  maxItems: 6
});

export const INSUFFICIENT_PREFIX = "No dispongo de información suficiente";
