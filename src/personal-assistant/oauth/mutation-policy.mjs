import { BLOCKED_BY_DEFAULT } from "../security/action-receipt.mjs";

/** Política hasta autorización humana + recibo verificable. */
export const EXTERNAL_MUTATIONS_LOCKED = true;

export const OAUTH_GATED_ACTIONS = [...BLOCKED_BY_DEFAULT];

export function assertOAuthGatedAction(action, { humanAuthorized = false, receiptVerified = false } = {}) {
  if (!OAUTH_GATED_ACTIONS.includes(action)) return;
  if (!humanAuthorized || !receiptVerified) {
    throw new Error(`Acción ${action} bloqueada hasta OAuth humano y recibo verificable`);
  }
}

export function describeMutationPolicy() {
  return {
    externalMutationsLocked: EXTERNAL_MUTATIONS_LOCKED,
    blockedActions: OAUTH_GATED_ACTIONS,
    note: "Envío Gmail y mutaciones Calendar permanecen bloqueados por defecto"
  };
}