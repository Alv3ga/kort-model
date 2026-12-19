import { DEFAULT_PAIRING_TTL_MS } from "./constants.mjs";
import {
  deriveConfirmKey,
  deriveHandshakeIkm,
  deriveSessionKey,
  generateX25519KeyPair,
  macConfirm,
  randomId,
  sasCode,
  secretsEqual
} from "./crypto.mjs";

export function createIdentity(role) {
  const identity = generateX25519KeyPair();
  return {
    role,
    identity,
    identityPublicB64: identity.publicB64,
    fingerprint: identity.publicB64
  };
}

export function beginPairingOffer({ deviceId, role, identity, ttlMs = DEFAULT_PAIRING_TTL_MS, nowMs = Date.now() }) {
  const ephemeral = generateX25519KeyPair();
  return {
    pairingId: randomId("pair"),
    deviceId,
    role,
    identityPublicB64: identity.publicB64,
    ephemeralPublicB64: ephemeral.publicB64,
    ephemeral,
    createdAt: nowMs,
    expiresAt: nowMs + ttlMs,
    isValid(at = Date.now()) {
      return at < this.expiresAt;
    }
  };
}

export function completeHandshakeMaterial({
  localRole,
  localIdentity,
  localEphemeral,
  peerIdentityPublicB64,
  peerEphemeralPublicB64,
  pairingId,
  sessionId,
  epoch = 1
}) {
  const ikm = deriveHandshakeIkm({
    localEphemeralPrivate: localEphemeral.privateKey,
    peerEphemeralPublicB64: peerEphemeralPublicB64,
    localIdentityPrivate: localIdentity.privateKey,
    peerIdentityPublicB64: peerIdentityPublicB64
  });
  const acerIdentityB64 = localRole === "acer" ? localIdentity.publicB64 : peerIdentityPublicB64;
  const pixelIdentityB64 = localRole === "pixel" ? localIdentity.publicB64 : peerIdentityPublicB64;
  const sas = sasCode({
    ikm,
    acerIdentityB64,
    pixelIdentityB64,
    pairingId
  });
  const confirmKey = deriveConfirmKey(ikm, pairingId);
  const sessionKey = deriveSessionKey(ikm, sessionId, epoch);
  return { ikm, sas, confirmKey, sessionKey };
}

export function verifyPeerConfirm({ confirmKey, sas, peerDeviceId, peerMac }) {
  const expected = macConfirm(confirmKey, sas, peerDeviceId);
  if (!secretsEqual(expected, peerMac)) {
    throw new Error("Confirmación de emparejamiento rechazada");
  }
  return true;
}

export function assertSasMatch(localSas, presentedSas) {
  if (typeof presentedSas !== "string" || presentedSas !== localSas) {
    throw new Error("Código de verificación SAS no coincide");
  }
}
