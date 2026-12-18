import { COMPANION_STATES } from "./constants.mjs";

/**
 * Transiciones válidas desde cada estado. Cualquier par no listado es inválido.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const VALID_TRANSITIONS = Object.freeze({
  aparicion: ["reposo"],
  reposo: ["escucha", "notificacion", "curiosidad", "aparicion"],
  curiosidad: ["escucha", "reposo", "regreso"],
  escucha: ["pensamiento", "regreso", "reposo", "recepcion_documento"],
  recepcion_documento: ["pensamiento", "escucha", "reposo", "regreso", "ejecucion"],
  pensamiento: ["respuesta", "ejecucion", "conversacion", "escucha", "regreso", "reposo"],
  ejecucion: ["respuesta", "pensamiento", "escucha", "regreso", "reposo"],
  respuesta: ["conversacion", "escucha", "regreso", "reposo", "ejecucion"],
  conversacion: ["escucha", "pensamiento", "regreso", "reposo", "recepcion_documento"],
  notificacion: ["conversacion", "escucha", "regreso", "reposo"],
  regreso: ["reposo"],
});

/** Pares explícitamente prohibidos (documentación y pruebas); el resto se deriva de VALID_TRANSITIONS. */
export const INVALID_TRANSITION_EXAMPLES = Object.freeze([
  ["reposo", "conversacion"],
  ["reposo", "pensamiento"],
  ["reposo", "regreso"],
  ["reposo", "escucha", "conversacion"],
  ["pensamiento", "notificacion"],
  ["regreso", "escucha"],
  ["regreso", "conversacion"],
  ["notificacion", "pensamiento"],
  ["aparicion", "escucha"],
  ["curiosidad", "pensamiento"],
  ["recepcion_documento", "notificacion"],
  ["ejecucion", "notificacion"],
  ["reposo", "ejecucion"],
]);

export function isValidTransition(from, to) {
  if (!COMPANION_STATES.includes(from) || !COMPANION_STATES.includes(to)) return false;
  if (from === to) return true;
  return (VALID_TRANSITIONS[from] ?? []).includes(to);
}

export function listValidTargets(from) {
  return [...(VALID_TRANSITIONS[from] ?? [])];
}