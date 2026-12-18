export const SYNC_API_VERSION = 1;
export const SYNC_PREFIX = "/sync/v1";
export const SYNC_KEY_INFO = "kort-sync-e2e-v1";
export const SYNC_ENVELOPE_AAD = "kort-sync-envelope-v1";
export const SYNC_AT_REST_LABEL = "kort-sync-store-at-rest-v1";

export const SYNC_NODE_ROLES = /** @type {const} */ (["acer", "pixel"]);
export const SYNC_CONTEXTS = /** @type {const} */ (["personal", "professional"]);
export const SYNC_RECORD_KINDS = /** @type {const} */ ([
  "preference",
  "memory",
  "alert",
  "receipt"
]);