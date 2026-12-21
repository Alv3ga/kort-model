export { createInjectableClock, resolveNowFn } from "./clock.mjs";
export {
  DEFAULT_QUIET_HOURS,
  isInQuietHours,
  localDayKey,
  normalizeQuietHours,
  quietHoursDecision
} from "./quiet-hours.mjs";
export {
  INTERVENTION_MODES,
  REVERSIBLE_LOCAL_ACTIONS,
  assertInterventionMode,
  evaluateIntervention,
  isReversibleLocalAction
} from "./intervention.mjs";
export { createProactiveStore, emptyProactiveState, PROACTIVE_STORE_VERSION } from "./store.mjs";
export { createProactiveCompanion } from "./engine.mjs";
export {
  PROACTIVITY_DECISIONS,
  evaluateProactivityDecision,
  mapPriorityToUrgency
} from "../intelligence/proactivity-gate.mjs";
