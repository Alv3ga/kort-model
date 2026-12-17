import { randomBytes } from "node:crypto";
import { sealText, openText } from "../../seal.mjs";

/**
 * @typedef {Object} CredentialStore
 * @property {(key: string) => Promise<Buffer|null>} get
 * @property {(key: string, value: Buffer) => Promise<void>} set
 * @property {(key: string) => Promise<void>} delete
 */

export function createInMemoryCredentialStore(encryptionKey = null) {
  /** @type {Map<string, Buffer>} */
  const map = new Map();
  const key = encryptionKey ?? randomBytes(32);

  return {
    kind: "memory-test",
    async get(name) {
      const blob = map.get(name);
      if (!blob) return null;
      if (blob[0] === 0x7b) return blob;
      return openText(blob, key, `cred:${name}`);
    },
    async set(name, value) {
      if (!Buffer.isBuffer(value)) throw new Error("Valor debe ser Buffer");
      map.set(name, sealText(value.toString("utf8"), key, `cred:${name}`));
    },
    async delete(name) {
      map.delete(name);
    }
  };
}

/**
 * Interfaz para Windows Credential Manager / OS Keychain.
 * En este repositorio público solo documentamos el contrato; la implementación real
 * se conecta en el cliente de escritorio con permisos del usuario.
 */
export function createSystemCredentialStoreInterface() {
  return {
    kind: "system-keychain-interface",
    platforms: ["win32-credential-manager", "darwin-keychain", "linux-secret-service"],
    async get(_name) {
      throw new Error("Almacén del sistema no enlazado en este entorno de pruebas");
    },
    async set(_name, _value) {
      throw new Error("Almacén del sistema no enlazado en este entorno de pruebas");
    },
    async delete(_name) {
      throw new Error("Almacén del sistema no enlazado en este entorno de pruebas");
    }
  };
}