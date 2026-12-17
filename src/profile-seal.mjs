import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { systemProtector } from "./os-key.mjs";
import { isSealed } from "./seal.mjs";
import { writeAtomic } from "./durable-file.mjs";

const KEY = "clave.dpapi";
const SYNTHETIC_KEY = "clave.sintetica";

async function header(file) {
  try {
    const bytes = await readFile(file);
    return isSealed(bytes) ? "sealed" : "plain";
  } catch (error) {
    if (error?.code === "ENOENT") return "absent";
    throw error;
  }
}

async function fileExists(file) {
  try {
    await readFile(file);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function prepare(dir, store, keyName) {
  const kinds = await Promise.all(["memoria.json", "sesion.json"].map(name => header(path.join(dir, name))));
  const present = kinds.filter(kind => kind !== "absent");
  if (present.includes("plain") && present.includes("sealed")) {
    throw new Error("El perfil mezcla datos cifrados y sin cifrar");
  }
  if (present.includes("plain")) return { key: null };
  if (!store) {
    if (present.includes("sealed")) throw new Error("La memoria cifrada no tiene clave");
    throw new Error("No hay almacén seguro. No se crea un perfil en texto claro.");
  }
  const keyFile = path.join(dir, keyName);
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

export function syntheticProtector() {
  return {
    async protect(key) {
      return Buffer.concat([Buffer.from("SYN1"), key]);
    },
    async unprotect(blob) {
      if (!Buffer.isBuffer(blob) || blob.length !== 36 || blob.subarray(0, 4).toString() !== "SYN1") {
        throw new Error("No se pudo usar el almacén del sistema");
      }
      return Buffer.from(blob.subarray(4));
    }
  };
}

export async function prepareProfile(dir, protector) {
  const store = protector === undefined ? await systemProtector() : protector;
  return prepare(dir, store, KEY);
}

export async function prepareSyntheticProfile(dir) {
  if (await fileExists(path.join(dir, KEY))) {
    throw new Error("El modo sintético no usa la clave del sistema");
  }
  const kinds = await Promise.all(["memoria.json", "sesion.json"].map(name => header(path.join(dir, name))));
  if (kinds.includes("plain")) throw new Error("El modo sintético no abre un perfil en texto claro.");
  return prepare(dir, syntheticProtector(), SYNTHETIC_KEY);
}
