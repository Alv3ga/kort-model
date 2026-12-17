import { createHash, randomUUID } from "node:crypto";

/** Acciones externas bloqueadas por defecto hasta autorización humana explícita. */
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

function digest(payload) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function createActionReceipt({ action, payload = {}, status = "proposed", id = randomUUID(), createdAt = new Date().toISOString() }) {
  if (BLOCKED_BY_DEFAULT.has(action) && status === "executed-local-only") {
    throw new Error("Mutación real bloqueada por política fail-closed");
  }
  const body = { id, action, status, payload, createdAt };
  return { ...body, sha256: digest(body) };
}

export function verifyActionReceipt(receipt) {
  const { sha256, ...rest } = receipt;
  return digest(rest) === sha256;
}

export function authorizeReceipt(receipt, humanAuthAt = new Date().toISOString()) {
  if (!verifyActionReceipt(receipt)) throw new Error("Recibo corrupto");
  if (receipt.status === "denied") throw new Error("Recibo denegado");
  const next = {
    ...receipt,
    status: BLOCKED_BY_DEFAULT.has(receipt.action) ? "executed-local-only" : "authorized",
    humanAuthAt
  };
  const { sha256: _drop, ...rest } = next;
  return { ...next, sha256: digest(rest) };
}

export function denyReceipt(receipt) {
  const next = { ...receipt, status: "denied" };
  const { sha256: _drop, ...rest } = next;
  return { ...next, sha256: digest(rest) };
}

export function assertExternalMutationAllowed(receipt) {
  if (BLOCKED_BY_DEFAULT.has(receipt.action)) {
    throw new Error(`Mutación real prohibida: ${receipt.action}`);
  }
  if (receipt.status !== "authorized") {
    throw new Error("Se requiere autorización humana explícita");
  }
}