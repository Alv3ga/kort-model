import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual
} from "node:crypto";
import {
  DEVICE_SYNC_CONFIRM_INFO,
  DEVICE_SYNC_ENVELOPE_AAD,
  DEVICE_SYNC_HKDF_SALT,
  DEVICE_SYNC_SAS_INFO,
  DEVICE_SYNC_SESSION_INFO,
  SAS_DIGITS
} from "./constants.mjs";

function requireKey32(key, label) {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error(`${label}: se requiere clave de 32 bytes`);
  }
}

export function generateX25519KeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    publicKey,
    privateKey,
    publicRaw: exportRawPublic(publicKey),
    publicB64: exportRawPublic(publicKey).toString("base64")
  };
}

export function exportRawPublic(publicKey) {
  const jwk = publicKey.export({ format: "jwk" });
  if (!jwk?.x) throw new Error("Clave pública X25519 no exportable");
  return Buffer.from(jwk.x, "base64url");
}

export function importRawPublic(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), "base64");
  if (buf.length !== 32) throw new Error("Clave pública X25519 no válida");
  return createPublicKey({
    key: { kty: "OKP", crv: "X25519", x: buf.toString("base64url") },
    format: "jwk"
  });
}

export function x25519Shared(privateKey, peerPublicRaw) {
  const peerPublic = importRawPublic(peerPublicRaw);
  return diffieHellman({ privateKey, publicKey: peerPublic });
}

export function hkdfSha256(ikm, info, length = 32) {
  return Buffer.from(hkdfSync("sha256", ikm, DEVICE_SYNC_HKDF_SALT, info, length));
}

/**
 * IKM = ECDH(efímeras) || ECDH(identidades). Autentica el par de largo plazo.
 */
export function deriveHandshakeIkm({
  localEphemeralPrivate,
  peerEphemeralPublicB64,
  localIdentityPrivate,
  peerIdentityPublicB64
}) {
  const eph = x25519Shared(localEphemeralPrivate, peerEphemeralPublicB64);
  const ident = x25519Shared(localIdentityPrivate, peerIdentityPublicB64);
  return Buffer.concat([eph, ident]);
}

export function deriveSessionKey(ikm, sessionId, epoch) {
  return hkdfSha256(ikm, `${DEVICE_SYNC_SESSION_INFO}:${sessionId}:${epoch}`, 32);
}

export function deriveConfirmKey(ikm, pairingId) {
  return hkdfSha256(ikm, `${DEVICE_SYNC_CONFIRM_INFO}:${pairingId}`, 32);
}

export function fingerprintPublic(publicB64) {
  return createHash("sha256").update(Buffer.from(publicB64, "base64")).digest("hex");
}

export function sasCode({ ikm, acerIdentityB64, pixelIdentityB64, pairingId }) {
  const material = Buffer.concat([
    Buffer.from(DEVICE_SYNC_SAS_INFO),
    Buffer.from(pairingId),
    Buffer.from(acerIdentityB64, "base64"),
    Buffer.from(pixelIdentityB64, "base64"),
    ikm
  ]);
  const digest = createHash("sha256").update(material).digest();
  const n = digest.readUInt32BE(0) % 10 ** SAS_DIGITS;
  return String(n).padStart(SAS_DIGITS, "0");
}

export function macConfirm(confirmKey, sas, deviceId) {
  requireKey32(confirmKey, "confirmKey");
  return createHash("sha256")
    .update(confirmKey)
    .update(String(sas))
    .update(String(deviceId))
    .digest("hex");
}

export function secretsEqual(a, b) {
  const left = Buffer.isBuffer(a) ? a : Buffer.from(String(a));
  const right = Buffer.isBuffer(b) ? b : Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function envelopeAad({ sessionId, epoch, from, to, seq, nonce }) {
  return `${DEVICE_SYNC_ENVELOPE_AAD}|${sessionId}|${epoch}|${from}|${to}|${seq}|${nonce}`;
}

export function encryptAuthenticated(sessionKey, value, aad) {
  requireKey32(sessionKey, "sessionKey");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sessionKey, iv);
  cipher.setAAD(Buffer.from(aad));
  const plain = Buffer.from(JSON.stringify(value), "utf8");
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: enc.toString("base64")
  };
}

export function decryptAuthenticated(sessionKey, blob, aad) {
  requireKey32(sessionKey, "sessionKey");
  if (!blob || typeof blob !== "object") throw new Error("Sobre cifrado no válido");
  const iv = Buffer.from(blob.iv, "base64");
  const tag = Buffer.from(blob.tag, "base64");
  const data = Buffer.from(blob.data, "base64");
  const decipher = createDecipheriv("aes-256-gcm", sessionKey, iv);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(plain.toString("utf8"));
}

export function randomNonceHex() {
  return randomBytes(12).toString("hex");
}

export function randomId(prefix) {
  return `${prefix}-${randomBytes(8).toString("hex")}`;
}
