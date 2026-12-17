import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { systemProtector } from "./os-key.mjs";
import { isSealed } from "./seal.mjs";
import { writeAtomic } from "./durable-file.mjs";

const KEY = "clave.dpapi";

async function header(file) {
  try {
    const bytes = await readFile(file);
    return isSealed(bytes) ? "sealed" : "plain";
  } catch (error) {
    if (error?.code === "ENOENT") return "absent";
    throw error;
  }
}

export async function prepareProfile(dir, protector) {
  const store = protector === undefined ? await systemProtector() : protector;
  if (!store) return { key: null };
  const kinds = await Promise.all(["memoria.json", "sesion.json"].map(name => header(path.join(dir, name))));
  const present = kinds.filter(kind => kind !== "absent");
  if (present.includes("plain") && present.includes("sealed")) {
    throw new Error("El perfil mezcla datos cifrados y sin cifrar");
  }
  if (present.includes("plain")) return { key: null };
  const keyFile = path.join(dir, KEY);
  try {
    const blob = await readFile(keyFile);
    const key = await store.unprotect(blob);
    if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("La clave del perfil no es válida");
    return { key };
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (present.includes("sealed")) throw new Error("La memoria cifrada no tiene clave");
  const key = randomBytes(32);
  await writeAtomic(keyFile, await store.protect(key));
  return { key };
}
