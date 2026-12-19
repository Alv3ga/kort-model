/**
 * Estados canónicos de presencia de Kort (MISIÓN 02).
 * Reutilizable en Windows Electron, Kortia Web y móvil WebView.
 */

/** Seis estados de interacción principales + ciclo de vida casita. */
export const CANONICAL_PRESENCE_STATES = Object.freeze([
  "reposo",
  "escucha",
  "pensamiento",
  "ejecucion",
  "recepcion_documento",
  "respuesta",
]);

export const LIFECYCLE_STATES = Object.freeze(["aparicion", "regreso"]);

export const ALL_CANONICAL_STATES = Object.freeze([
  ...LIFECYCLE_STATES,
  ...CANONICAL_PRESENCE_STATES,
]);

/** Estados del motor Windows (`desktop-companion`). */
export const WINDOWS_COMPANION_STATES = Object.freeze([
  "aparicion",
  "reposo",
  "escucha",
  "pensamiento",
  "ejecucion",
  "respuesta",
  "curiosidad",
  "recepcion_documento",
  "conversacion",
  "notificacion",
  "regreso",
]);

/** Subconjunto documentado de presencia Kortia (WealthOs / kortia-canon). */
export const KORTIA_PRESENCE_STATES = Object.freeze([
  "idle",
  "attention",
  "listening",
  "thinking",
  "talking",
  "joy",
  "alert",
  "approach",
  "absorb",
  "processing",
  "result",
  "waiting",
  "dormant",
  "celebration",
  "error",
]);

const WINDOWS_TO_CANONICAL = Object.freeze({
  aparicion: "aparicion",
  regreso: "regreso",
  reposo: "reposo",
  escucha: "escucha",
  pensamiento: "pensamiento",
  ejecucion: "ejecucion",
  recepcion_documento: "recepcion_documento",
  respuesta: "respuesta",
  conversacion: "respuesta",
  curiosidad: "escucha",
  notificacion: "reposo",
  acompanamiento: "respuesta",
  aviso: "reposo",
  resultados: "respuesta",
  regreso_casa: "regreso",
});

const KORTIA_TO_CANONICAL = Object.freeze({
  idle: "reposo",
  dormant: "reposo",
  waiting: "reposo",
  attention: "escucha",
  listening: "escucha",
  thinking: "pensamiento",
  processing: "ejecucion",
  approach: "aparicion",
  absorb: "recepcion_documento",
  result: "respuesta",
  talking: "respuesta",
  joy: "respuesta",
  celebration: "respuesta",
  alert: "escucha",
  error: "pensamiento",
});

/** Canon → estado motor Windows preferido (varios Windows pueden mapear al mismo canon). */
const CANONICAL_TO_WINDOWS_PREFERRED = Object.freeze({
  aparicion: "aparicion",
  regreso: "regreso",
  reposo: "reposo",
  escucha: "escucha",
  pensamiento: "pensamiento",
  ejecucion: "ejecucion",
  recepcion_documento: "recepcion_documento",
  respuesta: "respuesta",
});

/** Canon → Kortia representativo. */
const CANONICAL_TO_KORTIA_PREFERRED = Object.freeze({
  aparicion: "approach",
  regreso: "approach",
  reposo: "idle",
  escucha: "listening",
  pensamiento: "thinking",
  ejecucion: "processing",
  recepcion_documento: "absorb",
  respuesta: "talking",
});

export function isCanonicalPresenceState(state) {
  return CANONICAL_PRESENCE_STATES.includes(state);
}

export function isCanonicalState(state) {
  return ALL_CANONICAL_STATES.includes(state);
}

/**
 * @param {string} windowsState
 * @returns {string}
 */
export function canonicalFromWindowsState(windowsState) {
  const mapped = WINDOWS_TO_CANONICAL[windowsState];
  if (mapped) return mapped;
  return "reposo";
}

/**
 * @param {string} kortiaState
 * @returns {string}
 */
export function canonicalFromKortiaState(kortiaState) {
  const mapped = KORTIA_TO_CANONICAL[kortiaState];
  if (mapped) return mapped;
  return "reposo";
}

/**
 * @param {string} canonicalState
 * @returns {string}
 */
export function windowsStateFromCanonical(canonicalState) {
  return CANONICAL_TO_WINDOWS_PREFERRED[canonicalState] ?? "reposo";
}

/**
 * @param {string} canonicalState
 * @returns {string}
 */
export function kortiaStateFromCanonical(canonicalState) {
  return CANONICAL_TO_KORTIA_PREFERRED[canonicalState] ?? "idle";
}

/**
 * Normaliza cualquier entrada conocida al estado canónico de animación.
 * @param {string} input
 * @param {"windows"|"kortia"|"canonical"|"auto"} [source]
 */
export function normalizeToCanonical(input, source = "auto") {
  const key = String(input ?? "").trim();
  if (!key) return "reposo";
  if (ALL_CANONICAL_STATES.includes(key)) return key;
  if (source === "windows" || (source === "auto" && WINDOWS_COMPANION_STATES.includes(key))) {
    return canonicalFromWindowsState(key);
  }
  if (source === "kortia" || (source === "auto" && KORTIA_PRESENCE_STATES.includes(key))) {
    return canonicalFromKortiaState(key);
  }
  if (WINDOWS_TO_CANONICAL[key]) return WINDOWS_TO_CANONICAL[key];
  if (KORTIA_TO_CANONICAL[key]) return KORTIA_TO_CANONICAL[key];
  return "reposo";
}

/** Capacidades de presencia pedidas por la UI → estado real del motor Windows. */
export const PRESENCE_CAPABILITY_TO_ENGINE = Object.freeze({
  reposo: "reposo",
  escucha: "escucha",
  pensamiento: "pensamiento",
  conversacion: "conversacion",
  acompanamiento: "conversacion",
  ejecucion: "ejecucion",
  aviso: "notificacion",
  resultados: "respuesta",
  regreso_casa: "regreso",
});

export function engineStateFromPresenceCapability(capability) {
  const key = String(capability ?? "").trim();
  return PRESENCE_CAPABILITY_TO_ENGINE[key] ?? null;
}

export function exportStateMappings() {
  return {
    canonicalPresence: [...CANONICAL_PRESENCE_STATES],
    lifecycle: [...LIFECYCLE_STATES],
    windowsToCanonical: { ...WINDOWS_TO_CANONICAL },
    kortiaToCanonical: { ...KORTIA_TO_CANONICAL },
    canonicalToWindows: { ...CANONICAL_TO_WINDOWS_PREFERRED },
    canonicalToKortia: { ...CANONICAL_TO_KORTIA_PREFERRED },
  };
}