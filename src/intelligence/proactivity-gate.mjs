/**
 * Puerta determinista canónica única de proactividad y silencio (E10 + Lab II Mejora 4).
 *
 * Unifica los criterios de intervención (STAY_SILENT / DEFER / INTERVENE) para
 * `src/proactive/` y `src/personal-assistant/proactivity/` sin efectos secundarios externos.
 */

export const PROACTIVITY_DECISIONS = Object.freeze({
  STAY_SILENT: "STAY_SILENT",
  DEFER: "DEFER",
  INTERVENE: "INTERVENE"
});

export function mapPriorityToUrgency(priority) {
  const p = String(priority ?? "low").toLowerCase();
  if (p === "none") return "none";
  if (p === "urgent" || p === "critical") return "critical";
  if (p === "high") return "high";
  if (p === "normal" || p === "medium") return "medium";
  return "low";
}

export function evaluateProactivityDecision({
  urgency = "low",          // "none" | "low" | "medium" | "high" | "critical"
  relevance = 0.5,          // 0..1
  importance = null,        // 0..1 opcional (si se informa, se combina con relevance)
  opportunity = 1.0,        // 0..1 (oportunidad del momento para interrumpir)
  confidence = 0.8,         // 0..1
  userFocusMode = "available", // "available" | "focus" | "rest" | "dnd"
  quietHours = false,
  silentMode = false,
  alreadyNotified = false,
  suppressedByUser = false,
  expired = false,
  materialChange = false,
  actionable = true
} = {}) {
  const baseMeta = { externalSideEffects: false };

  if (suppressedByUser) {
    return { decision: "STAY_SILENT", reason: "suppressed_by_user", ...baseMeta };
  }
  if (expired) {
    return { decision: "STAY_SILENT", reason: "event_expired", ...baseMeta };
  }
  if (urgency === "none") {
    return { decision: "STAY_SILENT", reason: "zero_urgency", ...baseMeta };
  }
  if (alreadyNotified && !materialChange) {
    return { decision: "STAY_SILENT", reason: "duplicate_without_material_change", ...baseMeta };
  }
  if (confidence < 0.6) {
    return { decision: "STAY_SILENT", reason: "low_confidence_avoid_noise", ...baseMeta };
  }
  if (!actionable && urgency !== "critical") {
    return { decision: "STAY_SILENT", reason: "non_actionable_noise", ...baseMeta };
  }
  if (silentMode && urgency !== "critical") {
    return { decision: "STAY_SILENT", reason: "silent_mode_active", ...baseMeta };
  }
  if (quietHours && urgency !== "critical") {
    return { decision: "STAY_SILENT", reason: "quiet_hours_active", ...baseMeta };
  }
  if (userFocusMode === "dnd" && urgency !== "critical") {
    return { decision: "STAY_SILENT", reason: "do_not_disturb_active", ...baseMeta };
  }
  if (userFocusMode === "rest" && urgency !== "critical") {
    return { decision: "DEFER", reason: "rest_mode_defer_non_critical", ...baseMeta };
  }
  if (userFocusMode === "focus" && (urgency === "low" || urgency === "medium")) {
    return { decision: "DEFER", reason: "focus_mode_defer_non_urgent", ...baseMeta };
  }
  if (Number.isFinite(Number(opportunity)) && Number(opportunity) < 0.35 && urgency !== "critical") {
    return { decision: "DEFER", reason: "low_opportunity_defer", ...baseMeta };
  }
  const effectiveRelevance =
    importance !== null && Number.isFinite(Number(importance))
      ? Math.max(Number(relevance), Number(importance))
      : Number(relevance);
  if (urgency === "low" && effectiveRelevance < 0.75) {
    return { decision: "STAY_SILENT", reason: "low_urgency_low_relevance", ...baseMeta };
  }
  return { decision: "INTERVENE", reason: `value_verified:${urgency}`, ...baseMeta };
}
