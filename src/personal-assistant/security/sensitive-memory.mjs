import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const LABEL = "kort-personal-sensitive-v0";

/** Coste scrypt documentado (N=2^14, r=8, p=1; límite de memoria ~64 MiB). */
export const SCRYPT_DERIVE_OPTIONS = {
  N: 16384,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024
};

export function deriveKey(passphrase, salt) {
  return scryptSync(passphrase, salt, 32, SCRYPT_DERIVE_OPTIONS);
}

export function encryptSensitiveJson(value, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("Clave AES-256 requerida");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(LABEL));
  const plain = Buffer.from(JSON.stringify(value), "utf8");
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: enc.toString("base64") };
}

export function decryptSensitiveJson(blob, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("Clave AES-256 requerida");
  const iv = Buffer.from(blob.iv, "base64");
  const tag = Buffer.from(blob.tag, "base64");
  const data = Buffer.from(blob.data, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(LABEL));
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(plain.toString("utf8"));
}