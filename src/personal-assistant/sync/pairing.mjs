import { randomBytes } from "node:crypto";

/**
 * Secreto compartido efímero para emparejamiento local (sin nube ni terceros).
 */
export function createEphemeralPairingSecret() {
  return randomBytes(32);
}

export function pairingSecretToHex(secret) {
  return secret.toString("hex");
}

export function pairingSecretFromHex(hex) {
  if (typeof hex !== "string" || !/^[0-9a-f]{64}$/i.test(hex)) {
    throw new Error("Formato de secreto de emparejamiento no válido");
  }
  return Buffer.from(hex, "hex");
}

/**
 * Oferta de emparejamiento en el nodo que escucha (p. ej. Acer).
 */
export function createPairingOffer(nodeId, { ttlMs = 600_000 } = {}) {
  const secret = createEphemeralPairingSecret();
  const expiresAt = Date.now() + ttlMs;
  return {
    nodeId,
    secret,
    secretHex: pairingSecretToHex(secret),
    expiresAt,
    isValid() {
      return Date.now() < expiresAt;
    },
    consume(candidate) {
      if (!this.isValid()) throw new Error("Oferta de emparejamiento expirada");
      return candidate;
    }
  };
}