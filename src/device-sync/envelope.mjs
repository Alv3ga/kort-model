import { DEVICE_SYNC_API_VERSION } from "./constants.mjs";
import {
  decryptAuthenticated,
  encryptAuthenticated,
  envelopeAad,
  randomNonceHex
} from "./crypto.mjs";

export function sealEnvelope({ sessionKey, sessionId, epoch, from, to, seq, plain }) {
  const nonce = randomNonceHex();
  const aad = envelopeAad({ sessionId, epoch, from, to, seq, nonce });
  const ciphertext = encryptAuthenticated(sessionKey, plain, aad);
  return {
    v: DEVICE_SYNC_API_VERSION,
    type: "secure",
    sessionId,
    epoch,
    from,
    to,
    seq,
    nonce,
    ciphertext
  };
}

export function openEnvelope({ sessionKey, envelope, expectedTo }) {
  if (!envelope || envelope.type !== "secure") {
    throw new Error("Sobre seguro no válido");
  }
  if (expectedTo && envelope.to !== expectedTo) {
    throw new Error("Destinatario del sobre no coincide");
  }
  const aad = envelopeAad({
    sessionId: envelope.sessionId,
    epoch: envelope.epoch,
    from: envelope.from,
    to: envelope.to,
    seq: envelope.seq,
    nonce: envelope.nonce
  });
  return decryptAuthenticated(sessionKey, envelope.ciphertext, aad);
}

export function tamperEnvelope(envelope) {
  const copy = structuredClone(envelope);
  const raw = Buffer.from(copy.ciphertext.data, "base64");
  if (raw.length === 0) {
    copy.ciphertext.tag = Buffer.from(copy.ciphertext.tag, "base64");
    copy.ciphertext.tag[0] ^= 0xff;
    copy.ciphertext.tag = copy.ciphertext.tag.toString("base64");
    return copy;
  }
  raw[0] ^= 0xff;
  copy.ciphertext.data = raw.toString("base64");
  return copy;
}
