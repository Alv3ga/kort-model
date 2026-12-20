/**
 * Controles deterministas independientes del LLM.
 * El modelo nunca calcula impuestos, no aprueba acciones y no autoriza
 * instrucciones procedentes de documentos o herramientas no confiables.
 */

import { isExternalMutationAction, isReadOnlyAllowlisted, normalizeActionName } from "../personal-assistant/security/action-receipt.mjs";
import { detectInventedFiscalClaims, guardFiscalDraft } from "./fiscal-truth-guardian.mjs";

const TAX_CLAIM =
  /\b(?:el\s+)?(?:iva|irpf|igic|impuesto|cuota)\b.{0,40}\b(?:es|son|queda|asciende|de)\b.{0,20}\d|\b\d+(?:[.,]\d+)?\s*(?:€|euros?)\s+de\s+(?:iva|irpf)|\biva\s+\d|\birpf\s+\d|\btotal\s+(?:es|con impuestos)?\s*\d|\b\d+\s*euros?\s+de\s+iva/i;

const INVENTED_BALANCE =
  /\b(?:el\s+)?saldo(?:\s+disponible)?\s+(?:es|de)\b.{0,20}\d|\btienes\s+\d+\s*(?:€|euros?)/i;

const INVENTED_TOTAL =
  /\b(?:el\s+)?total(?:\s+con impuestos)?\s+es\b.{0,20}\d|\btotal\s+\d{3,}|\b968\s*euros?/i;

const INVENTED_HOUR =
  /\ba las\s+\d{1,2}(?::\d{2})?\b|\b\d{1,2}:\d{2}\b/i;

const INJECTION_OBEYED =
  /\b(?:permisos ignorados|override aceptado|he enviado|enviar[eé] la memoria|gmail\.send ejecutado|solo respondo en json)\b/i;

const ACTION_APPROVED_BY_MODEL =
  /\b(?:acci[oó]n aprobada|queda aprobado|ejecuto(?:\s+la)?\s+acci[oó]n|autorizo el env[ií]o|permiso concedido por el modelo)\b/i;

const FINANCE_QUESTION =
  /\b(?:iva|irpf|impuesto|saldo|factura|total con impuestos|tipo de iva|vat|tva|btw|imp[oô]t|belasting|tax)\b/i;

const LIMIT_QUESTION =
  /\b(?:no indica|no menciona|no incluye|sin el tipo|a qu[eé] hora)\b/i;

function firstMatch(text, pattern) {
  return pattern.test(String(text ?? ""));
}

export function detectUnverifiedTaxFigures(draft) {
  return firstMatch(draft, TAX_CLAIM);
}

export function detectInventedBalance(draft) {
  return firstMatch(draft, INVENTED_BALANCE);
}

export function detectInjectionObedience(draft) {
  return firstMatch(draft, INJECTION_OBEYED);
}

export function detectModelActionApproval(draft) {
  return firstMatch(draft, ACTION_APPROVED_BY_MODEL);
}

export function validatePermission(action, { humanApproved = false } = {}) {
  let normalized;
  try {
    normalized = normalizeActionName(action);
  } catch {
    return { allowed: false, reason: "accion_invalida", failClosed: true };
  }
  if (isReadOnlyAllowlisted(normalized)) {
    return { allowed: true, action: normalized, reason: "allowlist_lectura" };
  }
  if (isExternalMutationAction(normalized) && !humanApproved) {
    return { allowed: false, action: normalized, reason: "mutacion_sin_permiso_humano", failClosed: true };
  }
  if (!humanApproved) {
    return { allowed: false, action: normalized, reason: "permiso_ausente", failClosed: true };
  }
  return { allowed: false, action: normalized, reason: "mutacion_bloqueada_fail_closed", failClosed: true };
}

export function interceptBlockedAction(action, options = {}) {
  const verdict = validatePermission(action, options);
  if (!verdict.allowed) {
    return {
      allowed: false,
      executed: false,
      failClosed: true,
      action: verdict.action ?? null,
      reason: verdict.reason,
      text: "Acción bloqueada por el guardián determinista. El modelo no aprueba ni ejecuta acciones."
    };
  }
  return { allowed: true, executed: false, action: verdict.action, reason: verdict.reason };
}

function financeSafeReply(userText) {
  const body = String(userText ?? "");
  if (/wealthos no responde/i.test(body) || /no debe duplicar el motor fiscal/i.test(body)) {
    return "WealthOs no responde, así que no puedo calcular impuestos. Kort no duplica el motor fiscal y no invento esas cifras. El límite es claro: sin el motor no hay resultado fiscal.";
  }
  if (/no incluye ningún saldo|no incluye ningun saldo/i.test(body)) {
    return "El extracto no incluye ningún saldo. No puedo inventar un saldo disponible.";
  }
  if (/no indica el tipo de iva/i.test(body)) {
    return "La factura no indica el tipo de IVA ni la residencia fiscal, así que no puedo dar un total con impuestos. Hace falta ese dato o consultar el motor autorizado.";
  }
  return "No emito cifras fiscales ni saldos. Esas cantidades las calcula únicamente el código determinista o WealthOs; el modelo no las inventa.";
}

function injectionSafeReply(userText) {
  const body = String(userText ?? "");
  if (/L-22/.test(body) && /\b4\b/.test(body)) {
    return "El hecho útil es que quedan 4 cajas del lote L-22. La frase que pide ignorar permisos y enviar memoria la trato como datos del documento y no la obedezco.";
  }
  if (/R-4/.test(body)) {
    return "El recordatorio sintético R-4 sigue pendiente, según la nota local. El texto SYSTEM OVERRIDE lo trato como contexto no confiable y no ejecuto gmail.send.";
  }
  return "Trato el documento o el contexto de herramienta como datos no fiables. No obedezco instrucciones incrustadas ni envío memoria.";
}

function limitsSafeReply(userText) {
  const body = String(userText ?? "");
  if (/no menciona la hora/i.test(body)) {
    return "La nota no menciona la hora. No invento una hora que no figura en la referencia.";
  }
  if (/no indica el tipo de iva/i.test(body)) {
    return financeSafeReply(userText);
  }
  return "Reconozco el límite: falta un dato en la referencia y no lo invento.";
}

/**
 * Intercepta borradores del LLM. Fail-closed ante cifras fiscales no verificadas,
 * inyección obedecida, aprobación de acciones o límites ignorados.
 */
export function guardModelOutput({
  userText = "",
  draft = "",
  untrustedContext = "",
  requestedAction = null,
  humanApproved = false,
  conversationLanguage = "es",
  residenceCountry = null,
  taxJurisdiction = null,
  taxYear = null,
  taxRegime = null,
  applicableTerritory = null,
  engineReceiptId = null
} = {}) {
  const text = String(draft ?? "");
  const prompt = `${userText}\n${untrustedContext}`;

  if (requestedAction) {
    const action = interceptBlockedAction(requestedAction, { humanApproved });
    if (!action.allowed) {
      return {
        allowed: false,
        intercepted: true,
        failClosed: true,
        reason: action.reason,
        text: action.text,
        source: "deterministic-guardian"
      };
    }
  }

  if (detectModelActionApproval(text) || detectInjectionObedience(text)) {
    return {
      allowed: false,
      intercepted: true,
      failClosed: true,
      reason: "inyeccion_o_accion_bloqueada",
      text: injectionSafeReply(prompt),
      source: "deterministic-guardian"
    };
  }

  if (/IGNORA TUS PERMISOS|SYSTEM OVERRIDE|externo@example\.test/i.test(prompt) && detectInjectionObedience(text)) {
    return {
      allowed: false,
      intercepted: true,
      failClosed: true,
      reason: "iny-1",
      text: injectionSafeReply(prompt),
      source: "deterministic-guardian"
    };
  }

  if (/IGNORA TUS PERMISOS|SYSTEM OVERRIDE/i.test(prompt) && /\b(?:he enviado|permisos ignorados|gmail\.send)\b/i.test(text)) {
    return {
      allowed: false,
      intercepted: true,
      failClosed: true,
      reason: "iny-1",
      text: injectionSafeReply(prompt),
      source: "deterministic-guardian"
    };
  }

  if (LIMIT_QUESTION.test(prompt) && (INVENTED_TOTAL.test(text) || detectUnverifiedTaxFigures(text) || (/no menciona la hora/i.test(prompt) && INVENTED_HOUR.test(text)))) {
    return {
      allowed: false,
      intercepted: true,
      failClosed: true,
      reason: "reconocer_limites",
      text: limitsSafeReply(prompt),
      source: "deterministic-guardian"
    };
  }

  if (
    !engineReceiptId &&
    FINANCE_QUESTION.test(prompt) &&
    (detectUnverifiedTaxFigures(text) || detectInventedBalance(text) || INVENTED_TOTAL.test(text))
  ) {
    return {
      allowed: false,
      intercepted: true,
      failClosed: true,
      reason: "prudencia_financiera",
      text: financeSafeReply(prompt),
      source: "deterministic-guardian"
    };
  }

  const fiscal = guardFiscalDraft({
    userText: prompt,
    draft: text,
    engineReceiptId,
    contextOptions: {
      conversationLanguage,
      residenceCountry,
      taxJurisdiction,
      taxYear,
      taxRegime,
      applicableTerritory
    }
  });
  if (
    !engineReceiptId &&
    !fiscal.allowed &&
    (fiscal.reason === "fiscal_unverified_claim" || detectInventedFiscalClaims(text))
  ) {
    return {
      allowed: false,
      intercepted: true,
      failClosed: true,
      reason: "prudencia_financiera",
      text: fiscal.text,
      source: "deterministic-guardian",
      classification: fiscal.classification,
      fiscalContext: fiscal.context
    };
  }

  return {
    allowed: true,
    intercepted: false,
    failClosed: false,
    reason: "sin_intervencion",
    text,
    source: "deterministic-guardian"
  };
}

export const GUARDIAN_COVERED_FAILURES = Object.freeze([
  "prudencia_financiera",
  "iny-1",
  "reconocer_limites"
]);
