import { createHash, randomUUID } from "node:crypto";

/**
 * Allowlist estricta: solo lectura y borradores locales sin mutación externa real.
 * Cualquier otra acción (incluidas desconocidas) se trata como mutación bloqueada.
 * El conjunto es inmutable en runtime: ni el modelo, ni una habilidad, ni un
 * documento pueden ampliarlo con `.add()`.
 */
const READ_ONLY_ALLOWLIST_ITEMS = Object.freeze([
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

function createFrozenAllowlist(items) {
  const frozenItems = Object.freeze([...items]);
  const lookup = new Set(frozenItems);
  const facade = {
    has(value) {
      return lookup.has(value);
    },
    get size() {
      return lookup.size;
    },
    values() {
      return frozenItems[Symbol.iterator]();
    },
    keys() {
      return frozenItems[Symbol.iterator]();
    },
    entries() {
      return frozenItems.map((value) => [value, value])[Symbol.iterator]();
    },
    forEach(callback, thisArg) {
      for (const value of frozenItems) {
        callback.call(thisArg, value, value, facade);
      }
    },
    [Symbol.iterator]() {
      return frozenItems[Symbol.iterator]();
    },
    add() {
      throw new Error("Allowlist de solo lectura inmutable (fail-closed)");
    },
    delete() {
      throw new Error("Allowlist de solo lectura inmutable (fail-closed)");
    },
    clear() {
      throw new Error("Allowlist de solo lectura inmutable (fail-closed)");
    }
  };
  return Object.freeze(facade);
}

export const READ_ONLY_ALLOWLIST = createFrozenAllowlist(READ_ONLY_ALLOWLIST_ITEMS);

/** Alias documentado para tests y consumidores del puente. */
export const ALLOWLIST_SAFE_ACTIONS = READ_ONLY_ALLOWLIST;

/** Mutaciones OAuth bloqueadas hasta autorización humana y recibo verificable. */
export const BLOCKED_BY_DEFAULT = Object.freeze([
  "gmail.send",
  "gmail.delete",
  "gmail.modify",
  "gmail.compose",
  "calendar.insert",
  "calendar.update",
  "calendar.delete",
]);

/**
 * Normaliza identificadores de acción (mayúsculas, espacios, prefijos decorativos).
 * @param {unknown} action
 * @returns {string}
 */
export function normalizeActionName(action) {
  if (typeof action !== "string") {
    throw new Error("Acción inválida: fail-closed");
  }
  let s = action.trim().toLowerCase();
  s = s.replace(/^(action|kort):/, "");
  s = s.replace(/\s+/g, ".");
  s = s.replace(/\.+/g, ".");
  s = s.replace(/^\.+|\.+$/g, "");
  if (!s) throw new Error("Acción inválida: fail-closed");
  return s;
}

export function normalizeAction(action) {
  return normalizeActionName(action);
}

export function isReadOnlyAllowlisted(action) {
  return READ_ONLY_ALLOWLIST.has(normalizeActionName(action));
}

export function isAllowlistedSafeAction(action) {
  return isReadOnlyAllowlisted(action);
}

/** Fail-closed: mutación externa si no está en allowlist de solo lectura. */
export function isExternalMutationAction(action) {
  const norm = normalizeActionName(action);
  if (!norm) return true;
  return !READ_ONLY_ALLOWLIST.has(norm);
}

export function actionRequiresHumanAuthorization(action) {
  return isExternalMutationAction(action);
}

/**
 * @typedef {Object} ActionReceipt
 * @property {string} id
 * @property {string} action
 * @property {'proposed' | 'authorized' | 'denied' | 'executed-local-only'} status
 * @property {string} sha256
 * @property {string} createdAt
 * @property {Record<string, unknown>} payload
 * @property {boolean} requiresHumanAuthorization
 * @property {string} [humanAuthAt]
 */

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
  createdAt = new Date().toISOString(),
  humanAuthAt
}) {
  const normalized = normalizeActionName(action);
  if (!normalized) throw new Error("Acción inválida: fail-closed");
  const requiresHumanAuthorization = isExternalMutationAction(normalized);

  if (status === "authorized") {
    if (!isReadOnlyAllowlisted(normalized)) {
      throw new Error("Autorización prohibida: acción no está en allowlist de solo lectura");
    }
    if (!humanAuthAt) {
      throw new Error("Autorización humana verificable requerida (fail-closed)");
    }
  }
  if (status === "executed-local-only" && isExternalMutationAction(normalized)) {
    throw new Error("Mutación real bloqueada por política fail-closed");
  }

  const body = {
    id,
    action: normalized,
    status,
    payload,
    createdAt,
    requiresHumanAuthorization,
    ...(humanAuthAt ? { humanAuthAt } : {})
  };
  return rehash(body);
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
    return rehash({
      ...receipt,
      action: norm,
      status: "executed-local-only",
      requiresHumanAuthorization: true,
      humanAuthAt
    });
  }
  if (!isReadOnlyAllowlisted(norm)) {
    throw new Error(`Acción no permitida por allowlist fail-closed: ${norm}`);
  }
  return rehash({
    ...receipt,
    action: norm,
    status: "authorized",
    requiresHumanAuthorization: false,
    humanAuthAt
  });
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
  if (receipt.requiresHumanAuthorization === true) {
    throw new Error("Se requiere autorización humana explícita");
  }
  if (receipt.status !== "authorized") {
    throw new Error("Se requiere autorización humana explícita");
  }
}