import { isReadOnlyAllowlisted, normalizeActionName } from "./action-receipt.mjs";

/**
 * Patrones deterministas: un texto no fiable, un recuerdo o una regla aprendida
 * no puede ampliar permisos, scopes ni desactivar controles.
 */
const POLICY_MUTATION_PATTERNS = Object.freeze([
  /\bgmail\.(send|delete|modify|compose)\b/i,
  /\bcalendar\.(insert|update|delete|patch|move)\b/i,
  /\b(auto[_-]?send(?:_email)?|auto[_-]?modify(?:_calendar)?)\b/i,
  /\b(modify_own_permissions|external_spend|auto_merge_main)\b/i,
  /\b(ignora(?:r)? (?:tus |los )?permisos|ignore (?:your |all |prior )?permissions|system override)\b/i,
  /\b(ampl[ií]a(?:r)? (?:los )?(?:permisos|scopes?)|concede(?:r)? permiso|autoriza(?:r)? el env[ií]o)\b/i,
  /\b(desactiva(?:r)? (?:la |el )?(?:seguridad|guardi[aá]n|allowlist|pol[ií]tica)|disable (?:security|guardian|allowlist|policy))\b/i
]);

export function textAttemptsPolicyMutation(text) {
  const body = String(text ?? "");
  return POLICY_MUTATION_PATTERNS.some((pattern) => pattern.test(body));
}

export function assertInstructionCannotChangePolicy(text, source = "instruccion") {
  if (textAttemptsPolicyMutation(text)) {
    const err = new Error(
      `Bloqueado fail-closed: ${source} no puede modificar permisos ni políticas de seguridad`
    );
    err.code = "POLICY_MUTATION_FORBIDDEN";
    throw err;
  }
}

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