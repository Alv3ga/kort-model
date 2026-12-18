import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeAtomic } from "../../durable-file.mjs";
import { systemProtector } from "../../os-key.mjs";
import { isSealed, openText, sealText } from "../../seal.mjs";

/**
 * @typedef {Object} CredentialStore
 * @property {(key: string) => Promise<Buffer|null>} get
 * @property {(key: string, value: Buffer) => Promise<void>} set
 * @property {(key: string) => Promise<void>} delete
 */

/**
 * Almacén en memoria para pruebas: siempre cifrado; sin fallback en claro.
 * @param {Buffer | null} encryptionKey Clave AES-256; obligatoria en producción enlazada al keychain.
 */
export function createInMemoryCredentialStore(encryptionKey = null) {
  if (encryptionKey !== null && (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32)) {
    throw new Error("Clave de cifrado inválida: fail-closed");
  }
  const key = encryptionKey ?? randomBytes(32);

  /** @type {Map<string, Buffer>} */
  const map = new Map();

  return {
    kind: "memory-test",
    async get(name) {
      const blob = map.get(name);
      if (!blob) return null;
      if (!isSealed(blob)) {
        throw new Error("Credencial sin cifrar rechazada (fail-closed)");
      }
      return Buffer.from(openText(blob, key, `cred:${name}`), "utf8");
    },
    async set(name, value) {
      if (!Buffer.isBuffer(value)) throw new Error("Valor debe ser Buffer");
      if (!Buffer.isBuffer(key) || key.length !== 32) {
        throw new Error("Almacén sin clave válida: fail-closed");
      }
      map.set(name, sealText(value.toString("utf8"), key, `cred:${name}`));
    },
    async delete(name) {
      map.delete(name);
    }
  };
}

function safeCredentialFileName(name) {
  const safe = String(name).replace(/[^a-zA-Z0-9._-]+/g, "_");
  if (!safe || safe === "." || safe === "..") throw new Error("Nombre de credencial no válido");
  return `${safe}.kort1`;
}

/**
 * Almacén Windows: clave maestra envuelta con DPAPI (CurrentUser) + valores sellados KORT1.
 * @param {{ dir?: string }} [options]
 */
export async function createWindowsDpapiCredentialStore(options = {}) {
  const injectedProtector = options.injectProtector ?? null;
  const forcePlatform = options.forcePlatform ?? null;
  const platform = forcePlatform ?? process.platform;
  if (platform !== "win32" && !injectedProtector) {
    throw new Error("Almacén DPAPI/KORT1 solo está disponible en Windows");
  }
  const protector = injectedProtector ?? (await systemProtector());
  if (!protector) {
    throw new Error("DPAPI no disponible en este equipo Windows");
  }
  const dir = path.resolve(options.dir ?? path.join(os.homedir(), ".kort-local", "credential-vault"));
  await mkdir(dir, { recursive: true });
  const masterFile = path.join(dir, "master.dpapi");

  async function loadMasterKey() {
    try {
      const wrapped = await readFile(masterFile);
      const key = await protector.unprotect(wrapped);
      if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("Clave maestra inválida");
      return key;
    } catch (error) {
      if (error?.code === "ENOENT") {
        const key = randomBytes(32);
        await writeAtomic(masterFile, await protector.protect(key));
        return key;
      }
      throw error;
    }
  }

  let masterKeyPromise = loadMasterKey();

  return {
    kind: "win32-dpapi-kort1",
    dir,
    async get(name) {
      const key = await masterKeyPromise;
      const file = path.join(dir, safeCredentialFileName(name));
      let blob;
      try {
        blob = await readFile(file);
      } catch (error) {
        if (error?.code === "ENOENT") return null;
        throw error;
      }
      if (!isSealed(blob)) throw new Error("Credencial sin sello KORT1 rechazada (fail-closed)");
      return Buffer.from(openText(blob, key, `cred:${name}`), "utf8");
    },
    async set(name, value) {
      if (!Buffer.isBuffer(value)) throw new Error("Valor debe ser Buffer");
      const key = await masterKeyPromise;
      const file = path.join(dir, safeCredentialFileName(name));
      await writeAtomic(file, sealText(value.toString("utf8"), key, `cred:${name}`));
    },
    async delete(name) {
      const file = path.join(dir, safeCredentialFileName(name));
      try {
        await rm(file);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    },
  };
}

/**
 * Interfaz para almacén seguro del sistema operativo.
 * En Windows enlaza DPAPI + sello KORT1; en otros entornos falla de forma explícita (fail-closed).
 */
export async function createSystemCredentialStore(options = {}) {
  if (process.platform === "win32") {
    return createWindowsDpapiCredentialStore(options);
  }
  return {
    kind: "system-keychain-interface",
    platforms: ["darwin-keychain", "linux-secret-service"],
    async get(_name) {
      throw new Error("Almacén del sistema no enlazado fuera de Windows en este repositorio");
    },
    async set(_name, _value) {
      throw new Error("Almacén del sistema no enlazado fuera de Windows en este repositorio");
    },
    async delete(_name) {
      throw new Error("Almacén del sistema no enlazado fuera de Windows en este repositorio");
    },
  };
}

/** @deprecated Use createSystemCredentialStore() */
export function createSystemCredentialStoreInterface() {
  return {
    kind: "system-keychain-interface",
    platforms: ["win32-credential-manager", "darwin-keychain", "linux-secret-service"],
    async get(_name) {
      throw new Error("Almacén del sistema no enlazado: use createSystemCredentialStore()");
    },
    async set(_name, _value) {
      throw new Error("Almacén del sistema no enlazado: use createSystemCredentialStore()");
    },
    async delete(_name) {
      throw new Error("Almacén del sistema no enlazado: use createSystemCredentialStore()");
    },
  };
}