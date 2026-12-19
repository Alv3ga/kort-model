import {
  createActionReceipt,
  isExternalMutationAction,
  isReadOnlyAllowlisted,
  normalizeActionName
} from "../personal-assistant/security/action-receipt.mjs";

/** Modos estrictos de intervención del acompañamiento. */
export const INTERVENTION_MODES = Object.freeze(["observe", "suggest", "act"]);

export const REVERSIBLE_LOCAL_ACTIONS = Object.freeze([
  "gmail.read",
  "gmail.read.snapshot",
  "gmail.compose.draft",
  "calendar.read",
  "calendar.read.snapshot",
  "personal.set_mode",
  "personal.snooze",
  "personal.remind.local",
  "personal.local.notify"
]);

export function assertInterventionMode(mode) {
  if (!INTERVENTION_MODES.includes(mode)) {
    throw new Error("Modo de intervención no válido (fail-closed)");
  }
  return mode;
}

export function isReversibleLocalAction(action) {
  const normalized = normalizeActionName(action);
  return REVERSIBLE_LOCAL_ACTIONS.includes(normalized) && isReadOnlyAllowlisted(normalized);
}

/**
 * Decide si una acción puede ejecutarse en el modo actual.
 * `act` solo ejecuta acciones locales reversibles de la allowlist.
 * Envíos externos e irreversibles quedan pendientes de confirmación y nunca se despachan aquí.
 */
export function evaluateIntervention({ mode, action, confirmed = false }) {
  const interventionMode = assertInterventionMode(mode);
  const normalized = normalizeActionName(action);
  const external = isExternalMutationAction(normalized);
  const reversible = isReversibleLocalAction(normalized);

  if (interventionMode === "observe") {
    return {
      mode: interventionMode,
      action: normalized,
      execute: false,
      suggest: false,
      observe: true,
      requiresConfirmation: external || !reversible,
      reason: "observe_only"
    };
  }

  if (interventionMode === "suggest") {
    return {
      mode: interventionMode,
      action: normalized,
      execute: false,
      suggest: true,
      observe: true,
      requiresConfirmation: true,
      reason: "suggest_only"
    };
  }

  if (external || !reversible) {
    return {
      mode: interventionMode,
      action: normalized,
      execute: false,
      suggest: true,
      observe: true,
      requiresConfirmation: true,
      confirmed: confirmed === true,
      reason: confirmed ? "external_blocked_even_with_confirmation" : "confirmation_required"
    };
  }

  return {
    mode: interventionMode,
    action: normalized,
    execute: true,
    suggest: false,
    observe: true,
    requiresConfirmation: false,
    reason: "reversible_authorized"
  };
}

export function receiptForDecision(decision, payload = {}, createdAt) {
  const status = decision.execute ? "executed-local-only" : "proposed";
  return createActionReceipt({
    action: decision.action,
    payload: { ...payload, intervention: decision.mode, reason: decision.reason },
    status,
    createdAt
  });
}
