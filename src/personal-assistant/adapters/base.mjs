/**
 * Contrato común para fuentes personales (Gmail, Calendar, Drive, Garmin, …).
 * Las implementaciones no deben mutar servicios externos sin autorización humana.
 */

export const ADAPTER_KINDS = /** @type {const} */ ([
  "gmail",
  "calendar",
  "weather",
  "drive",
  "garmin",
  "sync"
]);

/**
 * @typedef {Object} PersonalSourceAdapter
 * @property {string} kind
 * @property {() => Promise<import('../types.mjs').AdapterSnapshot>} readSnapshot
 * @property {(context: 'personal' | 'professional' | 'all') => import('../types.mjs').AdapterSnapshot['items']} filterByContext
 */

export function assertAdapter(adapter) {
  if (!adapter || typeof adapter.kind !== "string") {
    throw new Error("Adaptador personal no válido");
  }
  if (!ADAPTER_KINDS.includes(adapter.kind)) {
    throw new Error(`Tipo de adaptador desconocido: ${adapter.kind}`);
  }
  if (typeof adapter.readSnapshot !== "function" || typeof adapter.filterByContext !== "function") {
    throw new Error("Adaptador incompleto: faltan readSnapshot o filterByContext");
  }
  return adapter;
}

/** Contrato documental de sincronización privada cifrada Acer ↔ Pixel (implementación en sync/). */
export function createSyncContractSkeleton(overrides = {}) {
  return {
    version: 1,
    transport: "local-pairing-only",
    encryption: "aes-256-gcm-e2e-plus-at-rest",
    integrity: "aes-gcm-auth-tag",
    antiReplay: "monotonic-seq-and-nonce",
    publicCloudPayload: "prohibido",
    states: ["disconnected", "pairing", "syncing", "paused"],
    merge: "vector-clock-lww-tombstone",
    pairing: "ephemeral-shared-secret-local-only",
    module: "src/personal-assistant/sync/",
    note: "Solo dispositivos emparejados; ningún texto personal en repositorio público ni CDN.",
    ...overrides
  };
}