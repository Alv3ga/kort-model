import { randomBytes } from "node:crypto";
import { SYNC_API_VERSION } from "./constants.mjs";
import { decryptSyncJson, encryptSyncJson } from "./crypto.mjs";

export function buildHealthPayload(node) {
  return {
    v: SYNC_API_VERSION,
    nodeId: node.nodeId,
    role: node.role,
    state: node.state,
    paired: Boolean(node.sessionId)
  };
}

/**
 * @typedef {Object} SyncEnvelope
 * @property {number} seq
 * @property {string} nonce
 * @property {{ iv: string, tag: string, data: string }} ciphertext
 */

export function sealMessage(sessionKey, peerId, seq, plain) {
  const nonce = randomBytes(12).toString("hex");
  const ciphertext = encryptSyncJson(sessionKey, plain, `${peerId}:${seq}`);
  return { seq, nonce, ciphertext };
}

export function openMessage(sessionKey, peerId, envelope) {
  return decryptSyncJson(sessionKey, envelope.ciphertext, `${peerId}:${envelope.seq}`);
}

export function nextSeq(counter) {
  return counter + 1;
}