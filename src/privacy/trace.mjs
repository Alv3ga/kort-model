import { redactNeedles, uniqueNeedles } from "./needles.mjs";
import { REDACTED } from "./contract.mjs";

const SECRET_PATTERNS = [
  /\bBearer\s+[A-Za-z0-9._\-+=/]{8,}/gi,
  /\b(?:api[_-]?key|token|secret|password|passwd|clave)\s*[:=]\s*\S+/gi,
  /\b[a-f0-9]{64}\b/gi
];

/**
 * Redacta secretos y needles de una traza. Fail-closed: si no se puede serializar,
 * se devuelve un marcador y nunca el valor original.
 */
export function redactTrace(value, needles = []) {
  let text;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    return REDACTED;
  }
  let output = redactNeedles(text, uniqueNeedles(needles));
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, REDACTED);
  }
  return output;
}

export function assertTraceHasNoSecrets(trace, needles = []) {
  const text = String(trace ?? "");
  for (const needle of uniqueNeedles(needles)) {
    if (needle.length >= 4 && text.includes(needle)) {
      throw new Error("La traza contiene un secreto");
    }
  }
  if (/\bBearer\s+[A-Za-z0-9._\-+=/]{8,}/i.test(text)) {
    throw new Error("La traza contiene una credencial");
  }
  return true;
}
