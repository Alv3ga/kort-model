/**
 * Contrato común para fuentes personales (Gmail, Calendar, Drive, Garmin, …).
 * Las implementaciones no deben mutar servicios externos sin autorización humana.
 */

export const ADAPTER_KINDS = /** @type {const} */ ([
  "gmail",
  "calendar",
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

/** Esqueleto de sincronización privada cifrada Acer ↔ Pixel (sin nube pública). */
export function createSyncContractSkeleton() {
  return {
    version: 1,
    transport: "local-pairing-only",
    encryption: "aes-256-gcm-chunked",
    publicCloudPayload: "prohibido",
    states: ["disconnected", "pairing", "syncing", "paused"],
    merge: "last-write-wins-with-audit-log",
    note: "Solo dispositivos emparejados; ningún texto personal en repositorio público ni CDN."
  };
}