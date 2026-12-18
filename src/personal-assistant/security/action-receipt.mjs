import { createHash, randomUUID } from "node:crypto";

/**
 * Allowlist estricta: solo lectura y borradores locales sin mutación externa real.
 * Cualquier otra acción (incluidas desconocidas) se trata como mutación bloqueada.
 */
export const READ_ONLY_ALLOWLIST = new Set([
  "gmail.read",
  "gmail.compose.draft",
  "calendar.read",
  "personal.set_mode",
  "personal.snooze",
  "personal.remind.local"
]);

/** @deprecated Usar isExternalMutationAction; se mantiene por compatibilidad de imports. */
export const BLOCKED_BY_DEFAULT = new Set([
  "gmail.send",
  "gmail.delete",
  "calendar.insert",
  "calendar.update",
  "calendar.delete"
]);

/**
 * @typedef {Object} ActionReceipt
 * @property {string} id
 * @property {string} action
 * @property {'proposed' | 'authorized' | 'denied' | 'executed-local-only'} status
 * @property {string} sha256
 * @property {string} createdAt
 * @property {Record<string, unknown>} payload
 * @property {string} [humanAuthAt]
 */

export function normalizeActionName(action) {
  return String(action ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ".")
    .replace(/\.+/g, ".")
    .replace(/^\.+|\.+$/g, "");
}

export function isReadOnlyAllowlisted(action) {
  return READ_ONLY_ALLOWLIST.has(normalizeActionName(action));
}

/** Fail-closed: mutación externa si no está en allowlist de solo lectura. */
export function isExternalMutationAction(action) {
  const norm = normalizeActionName(action);
  if (!norm) return true;
  return !READ_ONLY_ALLOWLIST.has(norm);
}

function digest(payload) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function rehash(receipt) {
  const { sha256: _drop, ...rest } = receipt;
  return { ...receipt, sha256: digest(rest) };
}

export function createActionReceipt({
  action,
  payload = {},
  status = "proposed",
  id = randomUUID(),
  createdAt = new Date().toISOString()
}) {
  const normalized = normalizeActionName(action);
  if (!normalized) throw new Error("Acción vacía");
  if (status === "authorized") {
    if (!isReadOnlyAllowlisted(normalized)) {
      throw new Error("Autorización prohibida: acción no está en allowlist de solo lectura");
    }
  }
  if (status === "executed-local-only" && isExternalMutationAction(normalized)) {
    throw new Error("Mutación real bloqueada por política fail-closed");
  }
  const body = { id, action: normalized, status, payload, createdAt };
  return { ...body, sha256: digest(body) };
}

export function verifyActionReceipt(receipt) {
  const { sha256, ...rest } = receipt;
  return digest(rest) === sha256;
}

export function authorizeReceipt(receipt, humanAuthAt = new Date().toISOString()) {
  if (!verifyActionReceipt(receipt)) throw new Error("Recibo corrupto");
  if (receipt.status === "denied") throw new Error("Recibo denegado");
  if (!humanAuthAt) throw new Error("Falta prueba de consentimiento humano (humanAuthAt)");
  const norm = normalizeActionName(receipt.action);
  if (isExternalMutationAction(norm)) {
    const next = rehash({ ...receipt, status: "executed-local-only", humanAuthAt });
    return next;
  }
  if (!isReadOnlyAllowlisted(norm)) {
    throw new Error(`Acción no permitida por allowlist fail-closed: ${norm}`);
  }
  return rehash({ ...receipt, status: "authorized", humanAuthAt });
}

export function denyReceipt(receipt) {
  return rehash({ ...receipt, status: "denied" });
}

export function assertExternalMutationAllowed(receipt) {
  const norm = normalizeActionName(receipt.action);
  if (isExternalMutationAction(norm)) {
    throw new Error(`Mutación real prohibida: ${norm}`);
  }
  if (!isReadOnlyAllowlisted(norm)) {
    throw new Error(`Acción no permitida: ${norm}`);
  }
  if (receipt.status !== "authorized") {
    throw new Error("Se requiere autorización humana explícita");
  }
}