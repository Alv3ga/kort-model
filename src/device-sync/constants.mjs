/** Protocolo cifrado Acer ↔ Pixel (Frente J). Transporte aislado; sin nube pública. */

export const DEVICE_SYNC_PROTOCOL = "kort-device-sync-v1";
export const DEVICE_SYNC_API_VERSION = 1;

export const DEVICE_SYNC_HKDF_SALT = "kort-device-sync-hkdf-salt-v1";
export const DEVICE_SYNC_SESSION_INFO = "kort-device-sync-session-v1";
export const DEVICE_SYNC_CONFIRM_INFO = "kort-device-sync-confirm-v1";
export const DEVICE_SYNC_ENVELOPE_AAD = "kort-device-sync-envelope-v1";
export const DEVICE_SYNC_SAS_INFO = "kort-device-sync-sas-v1";

export const DEVICE_ROLES = /** @type {const} */ (["acer", "pixel"]);

export const SYNC_COLLECTIONS = /** @type {const} */ ([
  "conversations",
  "reminders",
  "agenda",
  "notifications",
  "memory",
  "jobs"
]);

export const DEVICE_SYNC_STATES = /** @type {const} */ ([
  "disconnected",
  "pairing",
  "awaiting_verification",
  "paired",
  "syncing",
  "revoked"
]);

export const PAIRING_MESSAGE_TYPES = /** @type {const} */ ([
  "pair_hello",
  "pair_accept",
  "pair_confirm"
]);

export const SECURE_MESSAGE_TYPES = /** @type {const} */ ([
  "sync_offer",
  "sync_events",
  "sync_ack",
  "rotate",
  "rotate_ack",
  "revoke",
  "resume"
]);

export const LOOPBACK_HOSTS = /** @type {const} */ (["127.0.0.1", "::1", "localhost"]);

export const FORBIDDEN_MEMORY_KEYS = /** @type {const} */ ([
  "secret",
  "secrets",
  "password",
  "passwd",
  "token",
  "accessToken",
  "refreshToken",
  "apiKey",
  "privateKey",
  "credential",
  "credentials",
  "oauth",
  "pin"
]);

export const DEFAULT_PAIRING_TTL_MS = 600_000;
export const SAS_DIGITS = 6;
export const MAX_ENVELOPE_BYTES = 512_000;
