/**
 * Estados estructurados para Founder/Kort — lógica de negocio sin depender de frases literales.
 * Compatible con payloads legacy `["título", enlaces]` y con objeto `v:1`.
 */

export const REGISTRY_STATE_CODE = {
  UNKNOWN: "UNKNOWN",
  NO_AUTHORIZED_WORK: "NO_AUTHORIZED_WORK",
  AWAITING_AUTHORIZATION: "AWAITING_AUTHORIZATION",
  AUTHORIZED_ACTIVE: "AUTHORIZED_ACTIVE",
  WORK_COMPLETED: "WORK_COMPLETED",
  BLOCKED: "BLOCKED",
  CHECKS_FAILED: "CHECKS_FAILED",
  CORRUPT: "CORRUPT"
};

export const ACK_STATE = {
  UNKNOWN: "UNKNOWN",
  NONE: "NONE",
  PENDING: "PENDING",
  CONFIRMED: "CONFIRMED",
  EXPIRED: "EXPIRED"
};

export const PROJECT_LIFECYCLE = {
  AUSENTE: "ausente",
  DESACTUALIZADO: "desactualizado",
  SIN_TRABAJO_AUTORIZADO: "sin_trabajo_autorizado",
  ESPERANDO_AUTORIZACION: "esperando_autorizacion",
  EN_CURSO: "en_curso",
  TERMINADO: "terminado"
};

const VALID_CODES = new Set(Object.values(REGISTRY_STATE_CODE));
const VALID_ACK = new Set(Object.values(ACK_STATE));
const VALID_LIFECYCLE = new Set(Object.values(PROJECT_LIFECYCLE));

export function assertRegistryCode(code) {
  if (!VALID_CODES.has(code)) {
    throw new Error("Código de registro no válido: " + String(code));
  }
}

export function assertAckState(state) {
  if (!VALID_ACK.has(state)) {
    throw new Error("Estado de acuse no válido: " + String(state));
  }
}

export function legacyTitleToCode(title) {
  if (typeof title !== "string" || !title.trim()) return REGISTRY_STATE_CODE.UNKNOWN;
  const t = title.trim();
  if (/^sin trabajo autorizado en el registro\.?$/i.test(t)) return REGISTRY_STATE_CODE.NO_AUTHORIZED_WORK;
  if (/revisar el estado de autorización/i.test(t)) return REGISTRY_STATE_CODE.AWAITING_AUTHORIZATION;
  if (/falta un acuse/i.test(t)) return REGISTRY_STATE_CODE.BLOCKED;
  if (/\b(?:check|checks|ci|pruebas)\b.*\b(?:fallid|rojo|no pas)/i.test(t) || /\bfallid[oa]s?\b.*\b(?:check|checks|ci)\b/i.test(t)) {
    return REGISTRY_STATE_CODE.CHECKS_FAILED;
  }
  if (/\bbloquead[oa]\b/i.test(t) || /\bcompletad[oa]\b/i.test(t) || /\bterminad[oa]\b/i.test(t)) {
    if (/\bcompletad[oa]\b|\bterminad[oa]\b/i.test(t)) return REGISTRY_STATE_CODE.WORK_COMPLETED;
    return REGISTRY_STATE_CODE.BLOCKED;
  }
  if (/\ben ejecución\b|\bautorizad[oa]\b/i.test(t)) return REGISTRY_STATE_CODE.AUTHORIZED_ACTIVE;
  return REGISTRY_STATE_CODE.UNKNOWN;
}

export function legacyTitleToAck(title, structuredAck = null) {
  if (structuredAck && typeof structuredAck === "object") {
    const status = String(structuredAck.status ?? "UNKNOWN").toUpperCase();
    if (VALID_ACK.has(status)) return status;
    return ACK_STATE.UNKNOWN;
  }
  if (typeof title !== "string") return ACK_STATE.UNKNOWN;
  if (/falta un acuse/i.test(title)) return ACK_STATE.PENDING;
  if (/acuse confirmado|acuse recibido/i.test(title)) return ACK_STATE.CONFIRMED;
  if (/acuse expirado|acuse caducado/i.test(title)) return ACK_STATE.EXPIRED;
  return ACK_STATE.NONE;
}

/**
 * Parsea `estado` de una fila del observador (string JSON).
 */
export function parseStructuredEstado(raw) {
  if (typeof raw !== "string") {
    return entryFromParts(REGISTRY_STATE_CODE.CORRUPT, "Payload ilegible.", [], ACK_STATE.UNKNOWN, "legacy");
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return entryFromParts(REGISTRY_STATE_CODE.CORRUPT, "JSON inválido.", [], ACK_STATE.UNKNOWN, "legacy");
  }

  if (Array.isArray(data)) {
    if (typeof data[0] !== "string") {
      return entryFromParts(REGISTRY_STATE_CODE.CORRUPT, "Título ausente.", [], ACK_STATE.UNKNOWN, "legacy");
    }
    const title = data[0];
    const links = parseLegacyLinks(data[1]);
    const code = legacyTitleToCode(title);
    const ack = legacyTitleToAck(title);
    return entryFromParts(code, title, links, ack, "legacy");
  }

  if (data && typeof data === "object" && !Array.isArray(data)) {
    const v = data.v ?? 1;
    if (v !== 1) {
      return entryFromParts(REGISTRY_STATE_CODE.CORRUPT, "Versión de esquema desconocida.", [], ACK_STATE.UNKNOWN, "structured");
    }
    let code = String(data.code ?? REGISTRY_STATE_CODE.UNKNOWN).toUpperCase();
    if (!VALID_CODES.has(code)) code = REGISTRY_STATE_CODE.UNKNOWN;
    const title = typeof data.title === "string" ? data.title : "Sin título.";
    const links = parseStructuredLinks(data.links);
    const ack = legacyTitleToAck(title, data.ack);
    return entryFromParts(code, title, links, ack, "structured");
  }

  return entryFromParts(REGISTRY_STATE_CODE.CORRUPT, "Forma de estado no reconocida.", [], ACK_STATE.UNKNOWN, "legacy");
}

function entryFromParts(code, title, links, ackStatus, encoding) {
  assertRegistryCode(code);
  assertAckState(ackStatus);
  return {
    code,
    title,
    links,
    ack: { status: ackStatus, receiptId: null, expiresAt: null },
    encoding
  };
}

function parseLegacyLinks(value) {
  if (!Array.isArray(value)) return [];
  const links = [];
  for (const item of value) {
    if (!Array.isArray(item) || typeof item[0] !== "string" || typeof item[1] !== "string") continue;
    if (!item[1].startsWith("https://")) continue;
    links.push({ label: item[0], url: item[1] });
  }
  return links;
}

function parseStructuredLinks(value) {
  if (!Array.isArray(value)) return [];
  const links = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const label = item.label ?? item[0];
    const url = item.url ?? item[1];
    if (typeof label !== "string" || typeof url !== "string" || !url.startsWith("https://")) continue;
    links.push({ label, url });
  }
  return links;
}

export function codeFromActiveJob(job) {
  if (!job || typeof job !== "object") return null;
  const { canonicalDone, implementationAuthorized, nextAuthorizedActiveJobId } = job;
  if (
    typeof canonicalDone !== "boolean" ||
    typeof implementationAuthorized !== "boolean" ||
    !("nextAuthorizedActiveJobId" in job)
  ) {
    return null;
  }
  if (canonicalDone === true && implementationAuthorized === false && nextAuthorizedActiveJobId === null) {
    return REGISTRY_STATE_CODE.NO_AUTHORIZED_WORK;
  }
  return REGISTRY_STATE_CODE.AWAITING_AUTHORIZATION;
}

export function titleFromRegistryCode(code) {
  switch (code) {
    case REGISTRY_STATE_CODE.NO_AUTHORIZED_WORK:
      return "Sin trabajo autorizado en el registro.";
    case REGISTRY_STATE_CODE.AWAITING_AUTHORIZATION:
      return "Revisar el estado de autorización en Founder.";
    case REGISTRY_STATE_CODE.AUTHORIZED_ACTIVE:
      return "Trabajo autorizado activo en el registro.";
    case REGISTRY_STATE_CODE.WORK_COMPLETED:
      return "Trabajo marcado como completado en el registro.";
    case REGISTRY_STATE_CODE.CHECKS_FAILED:
      return "Comprobaciones fallidas en el registro.";
    case REGISTRY_STATE_CODE.BLOCKED:
      return "Tarea bloqueada en el registro.";
    case REGISTRY_STATE_CODE.CORRUPT:
      return "Estado corrupto o incompleto.";
    case REGISTRY_STATE_CODE.UNKNOWN:
    default:
      return "Sin verificar.";
  }
}

export function lifecycleFromEntry(entry, statusFreshness) {
  if (statusFreshness === "obsoleto" || statusFreshness === "sin-fecha") {
    return PROJECT_LIFECYCLE.DESACTUALIZADO;
  }
  if (!entry) return PROJECT_LIFECYCLE.AUSENTE;
  const code = entry.code ?? REGISTRY_STATE_CODE.UNKNOWN;
  switch (code) {
    case REGISTRY_STATE_CODE.NO_AUTHORIZED_WORK:
      return PROJECT_LIFECYCLE.SIN_TRABAJO_AUTORIZADO;
    case REGISTRY_STATE_CODE.AWAITING_AUTHORIZATION:
      return PROJECT_LIFECYCLE.ESPERANDO_AUTORIZACION;
    case REGISTRY_STATE_CODE.WORK_COMPLETED:
      return PROJECT_LIFECYCLE.TERMINADO;
    case REGISTRY_STATE_CODE.AUTHORIZED_ACTIVE:
    case REGISTRY_STATE_CODE.BLOCKED:
    case REGISTRY_STATE_CODE.CHECKS_FAILED:
      return PROJECT_LIFECYCLE.EN_CURSO;
    case REGISTRY_STATE_CODE.CORRUPT:
    case REGISTRY_STATE_CODE.UNKNOWN:
    default:
      return PROJECT_LIFECYCLE.EN_CURSO;
  }
}

/**
 * Acuses pendientes de forma determinista (estructurado primero, luego título legacy).
 */
export function pendingAcksFromStatus(status) {
  const pending = [];
  if (!status?.projects || typeof status.projects !== "object") return pending;
  for (const [project, entry] of Object.entries(status.projects)) {
    const structured = entry.structured ?? null;
    const ackStatus = structured?.ack?.status ?? legacyTitleToAck(entry.title ?? "");
    if (ackStatus === ACK_STATE.PENDING || ackStatus === ACK_STATE.EXPIRED) {
      pending.push({
        project,
        ackStatus,
        title: entry.title ?? "",
        observedAt: status.observedAt ?? null,
        source: status.source ?? "unknown"
      });
    }
  }
  pending.sort((a, b) => a.project.localeCompare(b.project));
  return pending;
}

export function enrichProjectEntry(parsed) {
  return {
    title: parsed.title,
    links: parsed.links,
    code: parsed.code,
    structured: parsed
  };
}

export function validateLifecycle(value) {
  if (!VALID_LIFECYCLE.has(value)) throw new Error("Ciclo de vida no válido: " + value);
  return value;
}