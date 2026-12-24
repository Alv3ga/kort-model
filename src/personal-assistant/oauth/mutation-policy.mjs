import { BLOCKED_BY_DEFAULT, normalizeActionName } from "../security/action-receipt.mjs";

/** Política hasta autorización humana + recibo verificable. Mientras esté bloqueada, ningún flag la abre. */
export const EXTERNAL_MUTATIONS_LOCKED = true;

export const OAUTH_GATED_ACTIONS = Object.freeze([...BLOCKED_BY_DEFAULT]);

export function assertOAuthGatedAction(action, { humanAuthorized = false, receiptVerified = false } = {}) {
  let normalized;
  try {
    normalized = normalizeActionName(action);
  } catch {
    throw new Error("Acción inválida: fail-closed");
  }
  if (!OAUTH_GATED_ACTIONS.includes(normalized)) return;
  if (EXTERNAL_MUTATIONS_LOCKED || !humanAuthorized || !receiptVerified) {
    throw new Error(`Acción ${normalized} bloqueada hasta OAuth humano y recibo verificable`);
  }
}

export function describeMutationPolicy() {
  return {
    externalMutationsLocked: EXTERNAL_MUTATIONS_LOCKED,
    blockedActions: OAUTH_GATED_ACTIONS,
    note: "Envío Gmail y mutaciones Calendar permanecen bloqueados por defecto"
  };
}