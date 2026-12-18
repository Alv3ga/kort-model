import { createHash, randomBytes } from "node:crypto";

export function createPkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge, method: "S256" };
}

export function createOAuthState() {
  return randomBytes(16).toString("hex");
}

/**
 * Valida estado OAuth sin registrar tokens en logs.
 */
export function validateOAuthCallback({ state, expectedState, codePresent }) {
  if (!codePresent) {
    return { ok: false, reason: "missing-code" };
  }
  if (!state || !expectedState || state !== expectedState) {
    return { ok: false, reason: "state-mismatch" };
  }
  return { ok: true, reason: "ok" };
}

export function redactTokenForLog(_token) {
  return "[REDACTED]";
}