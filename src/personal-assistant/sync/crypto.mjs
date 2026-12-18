import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { SYNC_ENVELOPE_AAD } from "./constants.mjs";

/**
 * @param {Buffer} pairingSecret 32+ bytes efímeros (solo emparejamiento local)
 * @param {string} sessionId
 */
export function deriveSessionKey(pairingSecret, sessionId) {
  if (!Buffer.isBuffer(pairingSecret) || pairingSecret.length < 16) {
    throw new Error("Secreto de emparejamiento no válido");
  }
  return Buffer.from(hkdfSync("sha256", pairingSecret, sessionId, SYNC_ENVELOPE_AAD, 32));
}

export function encryptSyncJson(sessionKey, value, aadExtra = "") {
  if (!Buffer.isBuffer(sessionKey) || sessionKey.length !== 32) {
    throw new Error("Clave de sesión AES-256 requerida");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sessionKey, iv);
  const aad = Buffer.from(`${SYNC_ENVELOPE_AAD}:${aadExtra}`);
  cipher.setAAD(aad);
  const plain = Buffer.from(JSON.stringify(value), "utf8");
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: enc.toString("base64")
  };
}

export function decryptSyncJson(sessionKey, blob, aadExtra = "") {
  if (!Buffer.isBuffer(sessionKey) || sessionKey.length !== 32) {
    throw new Error("Clave de sesión AES-256 requerida");
  }
  const iv = Buffer.from(blob.iv, "base64");
  const tag = Buffer.from(blob.tag, "base64");
  const data = Buffer.from(blob.data, "base64");
  const decipher = createDecipheriv("aes-256-gcm", sessionKey, iv);
  const aad = Buffer.from(`${SYNC_ENVELOPE_AAD}:${aadExtra}`);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(plain.toString("utf8"));
}

/**
 * Anti-replay: rechaza nonces repetidos y secuencias no crecientes por par (peerId).
 */
export function createReplayGuard({ maxEntries = 4096 } = {}) {
  /** @type {Map<string, number>} */
  const lastSeq = new Map();
  /** @type {Set<string>} */
  const seenNonces = new Set();
  /** @type {string[]} */
  const nonceQueue = [];

  function prune() {
    while (nonceQueue.length > maxEntries) {
      const old = nonceQueue.shift();
      if (old) seenNonces.delete(old);
    }
  }

  return {
    assertFresh(peerId, seq, nonceHex) {
      if (typeof peerId !== "string" || !peerId || typeof seq !== "number" || seq < 0) {
        throw new Error("Metadatos anti-replay no válidos");
      }
      if (typeof nonceHex !== "string" || nonceHex.length < 16) {
        throw new Error("Nonce no válido");
      }
      const prev = lastSeq.get(peerId) ?? -1;
      if (seq <= prev) {
        throw new Error("Secuencia anti-replay rechazada");
      }
      const nonceKey = `${peerId}:${nonceHex}`;
      if (seenNonces.has(nonceKey)) {
        throw new Error("Replay detectado");
      }
      lastSeq.set(peerId, seq);
      seenNonces.add(nonceKey);
      nonceQueue.push(nonceKey);
      prune();
    },
    snapshot() {
      return { lastSeq: Object.fromEntries(lastSeq), nonceCount: seenNonces.size };
    }
  };
}

export function secretsEqual(a, b) {
  if (!Buffer.isBuffer(a) || !Buffer.isBuffer(b) || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}