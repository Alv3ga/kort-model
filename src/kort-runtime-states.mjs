/**
 * Estados reales del motor de runtime / compañero Windows.
 * Complementa la fachada de presencia sin duplicar la máquina de estados.
 */
export {
  WINDOWS_COMPANION_STATES,
  ALL_CANONICAL_STATES,
  LIFECYCLE_STATES,
  canonicalFromWindowsState,
  windowsStateFromCanonical
} from "./kort-identity/states.mjs";

export { COMPANION_STATES, COMPANION_STATE_UI_ALIAS } from "./desktop-companion/constants.mjs";
