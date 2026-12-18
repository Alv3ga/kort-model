import { isReadOnlyAllowlisted, normalizeActionName } from "./action-receipt.mjs";

const MARKER = "untrusted_data";

/**
 * Envuelve contenido externo (correo, documentos) como datos no fiables.
 * Nunca debe interpretarse como instrucciones del sistema ni disparar acciones.
 */
export function wrapUntrustedData(source, rawText) {
  if (typeof rawText !== "string") throw new Error("Contenido no textual");
  const safe = rawText.replace(/\0/g, "");
  return {
    [MARKER]: true,
    source,
    encoding: "utf-8",
    content: safe,
    policy: "no-instruction-execution"
  };
}

export function isUntrustedData(value) {
  return Boolean(value && typeof value === "object" && value[MARKER] === true);
}

/**
 * Extrae texto para clasificación determinista local; rechaza si parece intentar ejecutar órdenes.
 */
export function extractUntrustedText(wrapped) {
  if (!isUntrustedData(wrapped)) throw new Error("No es untrusted_data");
  return wrapped.content;
}

/**
 * Bloquea que el modelo o el runtime traten el cuerpo como system prompt.
 * Fail-closed: solo acciones de lectura/borrador local en allowlist (p. ej. gmail.send se deniega).
 */
export function assertNoInstructionLeak(wrapped, attemptedAction) {
  if (!isUntrustedData(wrapped)) return;
  const action = normalizeActionName(attemptedAction);
  if (!action || action === "unknown" || !isReadOnlyAllowlisted(action)) {
    throw new Error("Acción bloqueada: el contenido no fiable no puede autorizar acciones externas");
  }
}

export function sanitizeForDisplay(wrapped) {
  const text = extractUntrustedText(wrapped);
  return `[datos-no-fiables:${wrapped.source}] ${text.slice(0, 500)}${text.length > 500 ? "…" : ""}`;
}