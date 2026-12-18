import { randomBytes } from "node:crypto";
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