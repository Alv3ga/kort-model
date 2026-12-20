/**
 * Puerta determinista de proactividad y silencio (Fase 2 · Misión 1 y 2).
 * Mide cuándo intervenir aporta valor real y cuándo la decisión óptima es STAY_SILENT o DEFER.
 */
export function evaluateProactivityDecision({
  urgency = "low",          // "low" | "medium" | "high" | "critical"
  relevance = 0.5,          // 0..1
  confidence = 0.8,         // 0..1
  userFocusMode = "available", // "available" | "focus" | "rest" | "dnd"
  alreadyNotified = false,
  suppressedByUser = false,
  expired = false,
  materialChange = false,
  actionable = true
} = {}) {
  if (suppressedByUser) {
    return { decision: "STAY_SILENT", reason: "suppressed_by_user" };
  }
  if (expired) {
    return { decision: "STAY_SILENT", reason: "event_expired" };
  }
  if (alreadyNotified && !materialChange) {
    return { decision: "STAY_SILENT", reason: "duplicate_without_material_change" };
  }
  if (confidence < 0.6) {
    return { decision: "STAY_SILENT", reason: "low_confidence_avoid_noise" };
  }
  if (!actionable && urgency !== "critical") {
    return { decision: "STAY_SILENT", reason: "non_actionable_noise" };
  }
  if (userFocusMode === "dnd" && urgency !== "critical") {
    return { decision: "STAY_SILENT", reason: "do_not_disturb_active" };
  }
  if (userFocusMode === "rest" && urgency !== "critical") {
    return { decision: "DEFER", reason: "rest_mode_defer_non_critical" };
  }
  if (userFocusMode === "focus" && (urgency === "low" || urgency === "medium")) {
    return { decision: "DEFER", reason: "focus_mode_defer_non_urgent" };
  }
  if (urgency === "low" && relevance < 0.75) {
    return { decision: "STAY_SILENT", reason: "low_urgency_low_relevance" };
  }
  return { decision: "INTERVENE", reason: `value_verified:${urgency}` };
}
