import { FORBIDDEN_MEMORY_KEYS, SYNC_COLLECTIONS } from "./constants.mjs";

function hasForbiddenKey(value, depth = 0) {
  if (value == null || depth > 6) return false;
  if (Array.isArray(value)) return value.some((item) => hasForbiddenKey(item, depth + 1));
  if (typeof value !== "object") return false;
  for (const [key, nested] of Object.entries(value)) {
    const normalized = key.toLowerCase();
    if (FORBIDDEN_MEMORY_KEYS.some((forbidden) => normalized === forbidden.toLowerCase())) {
      return true;
    }
    if (hasForbiddenKey(nested, depth + 1)) return true;
  }
  return false;
}

export function assertCollection(collection) {
  if (!SYNC_COLLECTIONS.includes(collection)) {
    throw new Error(`Colección de continuidad no permitida: ${collection}`);
  }
}

/**
 * Memoria: solo entradas con syncable===true y authorized===true.
 * Secretos, memoria privada y material de credenciales nunca cruzan el enlace.
 */
export function isAuthorizedMemory(entry) {
  if (!entry || typeof entry !== "object") return false;
  if (entry.secret === true || entry.private === true || entry.unauthorized === true) return false;
  if (entry.classification === "secret" || entry.classification === "private") return false;
  if (entry.syncable !== true || entry.authorized !== true) return false;
  if (hasForbiddenKey(entry.payload)) return false;
  return true;
}

export function isSyncableRecord(collection, record) {
  assertCollection(collection);
  if (!record || typeof record !== "object") return false;
  if (record.secret === true || record.private === true) return false;
  if (hasForbiddenKey(record.payload)) return false;
  if (collection === "memory") return isAuthorizedMemory(record);
  if (record.syncable === false) return false;
  return true;
}

export function filterSyncableRecords(collection, records) {
  return records.filter((record) => isSyncableRecord(collection, record));
}

export function sanitizeOutboundRecord(collection, record) {
  if (!isSyncableRecord(collection, record)) return null;
  return structuredClone(record);
}
