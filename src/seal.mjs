import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const MARK = Buffer.from("KORT1");

export function isSealed(bytes) {
  return Buffer.isBuffer(bytes) && bytes.length >= MARK.length && bytes.subarray(0, MARK.length).equals(MARK);
}

export function sealText(text, key, label) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("Clave no válida");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(label));
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([MARK, iv, cipher.getAuthTag(), data]);
}

export function openText(bytes, key, label) {
  if (!Buffer.isBuffer(key) || key.length !== 32 || !isSealed(bytes) || bytes.length < MARK.length + 12 + 16) {
    throw new Error("No se pudo abrir el archivo cifrado");
  }
  const iv = bytes.subarray(5, 17);
  const tag = bytes.subarray(17, 33);
  const data = bytes.subarray(33);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(label));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("No se pudo abrir el archivo cifrado");
  }
}
