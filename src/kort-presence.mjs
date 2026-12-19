/**
 * Fachada de presencia de Kort (Frente I).
 * Reexporta las 9 capacidades visuales reales y su mapeo al motor Windows.
 * No introduce identidad nueva ni assets distintos de kort-original.
 */
export {
  PRESENCE_CAPABILITY_TO_ENGINE,
  engineStateFromPresenceCapability,
  CANONICAL_PRESENCE_STATES,
  normalizeToCanonical
} from "./kort-identity/states.mjs";

export const FRENTE_I_PRESENCE_CAPABILITIES = Object.freeze([
  "reposo",
  "escucha",
  "pensamiento",
  "conversacion",
  "acompanamiento",
  "ejecucion",
  "aviso",
  "resultados",
  "regreso_casa"
]);
