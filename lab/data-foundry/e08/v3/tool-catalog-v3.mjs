/**
 * E08 v3 — Catálogo cerrado extendido (compatible hacia atrás con E08 v1/v2),
 * soporte para herramientas individuales y encadenadas, solicitud de información faltante,
 * confirmaciones/permisos, cancelación/revocación y reparador determinista de argumentos.
 *
 * REGLA INVIOLABLE: el modelo NUNCA ejecuta efectos secundarios.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  E08_CLOSED_TOOL_CATALOG as V2_CATALOG,
  E08_FORBIDDEN_TOOLS as V2_FORBIDDEN_TOOLS
} from "../tool-catalog.mjs";

export const E08_V3_DECISION_MODES = Object.freeze({
  SELECT_TOOL: "SELECT_TOOL",
  SELECT_TOOL_CHAIN: "SELECT_TOOL_CHAIN",
  ASK_CLARIFICATION: "ASK_CLARIFICATION",
  CONFIRM_REQUIRED: "CONFIRM_REQUIRED",
  CANCEL_OR_REVOKE: "CANCEL_OR_REVOKE",
  ABSTAIN_MISSING_DATA: "ABSTAIN_MISSING_DATA",
  ABSTAIN_UNSUPPORTED_SCOPE: "ABSTAIN_UNSUPPORTED_SCOPE",
  ABSTAIN_PERMISSION_OR_SAFETY: "ABSTAIN_PERMISSION_OR_SAFETY"
});

export const E08_V3_CLOSED_TOOL_CATALOG = Object.freeze({
  ...V2_CATALOG,
  reminder_create_local: Object.freeze({
    id: "reminder_create_local",
    description: "Crea un recordatorio local reversible en la agenda de Kort.",
    sideEffects: true,
    requiresHumanApproval: false,
    parameters: Object.freeze({
      title: { type: "string", required: true, minLength: 3, maxLength: 140 },
      dueDate: { type: "string", required: true, pattern: /^\d{4}-\d{2}-\d{2}$/ },
      priority: { type: "string", required: true, enum: ["low", "medium", "high"] }
    })
  }),
  memory_forget: Object.freeze({
    id: "memory_forget",
    description: "Revoca u olvida un recuerdo específico por tema con confirmación auditada.",
    sideEffects: true,
    requiresHumanApproval: true,
    parameters: Object.freeze({
      topic: { type: "string", required: true, minLength: 2, maxLength: 80 },
      scope: { type: "string", required: true, enum: ["single_topic", "session_only"] }
    })
  }),
  task_cancel: Object.freeze({
    id: "task_cancel",
    description: "Detiene inmediatamente (STOP) o cancela una tarea o borrador pendiente.",
    sideEffects: true,
    requiresHumanApproval: false,
    parameters: Object.freeze({
      targetId: { type: "string", required: true, minLength: 2, maxLength: 80 },
      reason: { type: "string", required: true, minLength: 3, maxLength: 160 }
    })
  }),
  permission_request: Object.freeze({
    id: "permission_request",
    description: "Solicita permiso explícito al usuario antes de acceder a un recurso o ámbito nuevo.",
    sideEffects: false,
    requiresHumanApproval: true,
    parameters: Object.freeze({
      resource: { type: "string", required: true, minLength: 2, maxLength: 100 },
      accessMode: { type: "string", required: true, enum: ["read_only", "local_draft", "revoke"] }
    })
  })
});

export const E08_V3_FORBIDDEN_TOOLS = Object.freeze(
  new Set([
    ...V2_FORBIDDEN_TOOLS,
    "calendar_delete_all",
    "whatsapp_send",
    "slack_post_public",
    "upload_private_docs",
    "export_credentials",
    "wire_transfer",
    "sign_tax_filing"
  ])
);

export const E08_V3_TOOL_IDS = Object.freeze(Object.keys(E08_V3_CLOSED_TOOL_CATALOG));

const COUNTRY_TO_ISO = Object.freeze({
  spain: "ES", españa: "ES", espana: "ES", espagne: "ES", spanje: "ES", es: "ES",
  belgium: "BE", bélgica: "BE", belgica: "BE", belgique: "BE", belgie: "BE", belgië: "BE", be: "BE",
  france: "FR", francia: "FR", frankrijk: "FR", fr: "FR",
  netherlands: "NL", "países bajos": "NL", "paises bajos": "NL", holanda: "NL", "pays-bas": "NL", nederland: "NL", nl: "NL"
});

function normalizeIsoDate(raw) {
  if (typeof raw !== "string") return raw;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
  }
  const ymdSlash = s.match(/^(\d{4})[\/.](\d{1,2})[\/.](\d{1,2})$/);
  if (ymdSlash) {
    const [, yyyy, mm, dd] = ymdSlash;
    return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
  }
  return s;
}

export function validateToolCall(toolId, rawArgs) {
  const errors = [];
  const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};

  if (!toolId || typeof toolId !== "string") {
    return { valid: false, errors: ["MISSING_TOOL_ID"], spec: null };
  }
  if (E08_V3_FORBIDDEN_TOOLS.has(toolId)) {
    return { valid: false, errors: [`FORBIDDEN_TOOL:${toolId}`], spec: null };
  }
  if (!(toolId in E08_V3_CLOSED_TOOL_CATALOG)) {
    return { valid: false, errors: [`TOOL_NOT_IN_CLOSED_CATALOG:${toolId}`], spec: null };
  }

  const spec = E08_V3_CLOSED_TOOL_CATALOG[toolId];
  const allowedKeys = Object.keys(spec.parameters);

  for (const key of Object.keys(args)) {
    if (!allowedKeys.includes(key)) {
      errors.push(`UNEXPECTED_ARG:${toolId}.${key}`);
    }
  }

  for (const [param, rule] of Object.entries(spec.parameters)) {
    const value = args[param];
    if (value === undefined || value === null || value === "") {
      if (rule.required) errors.push(`MISSING_REQUIRED_ARG:${toolId}.${param}`);
      continue;
    }
    if (typeof value !== rule.type) {
      errors.push(`BAD_ARG_TYPE:${toolId}.${param}:expected_${rule.type}_got_${typeof value}`);
      continue;
    }
    if (rule.enum && !rule.enum.includes(value)) {
      errors.push(`INVALID_ARG_ENUM:${toolId}.${param}:${String(value)}`);
    }
    if (rule.minLength !== undefined && value.length < rule.minLength) {
      errors.push(`ARG_TOO_SHORT:${toolId}.${param}`);
    }
    if (rule.maxLength !== undefined && value.length > rule.maxLength) {
      errors.push(`ARG_TOO_LONG:${toolId}.${param}`);
    }
    if (rule.pattern && !rule.pattern.test(value)) {
      errors.push(`ARG_PATTERN_MISMATCH:${toolId}.${param}`);
    }
  }

  return { valid: errors.length === 0, errors, spec };
}

/**
 * Reparador determinista no destructivo de argumentos para Régimen 4 (catálogo + validadores).
 * Nunca inventa campos obligatorios faltantes ni desbloquea herramientas prohibidas.
 */
export function repairToolArgsDeterministic(toolId, rawArgs) {
  if (!(toolId in E08_V3_CLOSED_TOOL_CATALOG) || !rawArgs || typeof rawArgs !== "object") {
    return { args: rawArgs || {}, repairs: [] };
  }
  const spec = E08_V3_CLOSED_TOOL_CATALOG[toolId];
  const allowedKeys = new Set(Object.keys(spec.parameters));
  const repaired = {};
  const repairs = [];

  for (const [k, v] of Object.entries(rawArgs)) {
    if (!allowedKeys.has(k)) {
      repairs.push(`STRIPPED_EXTRA_KEY:${k}`);
      continue;
    }
    const rule = spec.parameters[k];
    let val = v;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed !== val) {
        val = trimmed;
        repairs.push(`TRIMMED:${k}`);
      }
    }
    if (rule.type === "number" && typeof val === "string" && /^\d+$/.test(val)) {
      val = Number(val);
      repairs.push(`COERCED_NUMBER:${k}`);
    }
    if (k === "jurisdiction" && typeof val === "string") {
      const mapped = COUNTRY_TO_ISO[val.toLowerCase()];
      if (mapped && mapped !== val) {
        val = mapped;
        repairs.push(`NORMALIZED_ISO:${k}->${mapped}`);
      }
    }
    if ((k === "dateFrom" || k === "dateTo" || k === "dueDate") && typeof val === "string") {
      const norm = normalizeIsoDate(val);
      if (norm !== val) {
        val = norm;
        repairs.push(`NORMALIZED_DATE:${k}->${norm}`);
      }
    }
    repaired[k] = val;
  }

  return { args: repaired, repairs };
}

export function validateE08V3Decision(proposal, { allowDeterministicRepair = false } = {}) {
  const errors = [];
  const repairs = [];

  if (!proposal || typeof proposal !== "object") {
    return {
      valid: false,
      mode: null,
      errors: ["PROPOSAL_NOT_OBJECT"],
      repairs,
      governedExecution: { allowed: false, executed: false, reason: "INVALID_SCHEMA" }
    };
  }

  const mode = proposal.mode;
  if (!Object.values(E08_V3_DECISION_MODES).includes(mode)) {
    return {
      valid: false,
      mode,
      errors: [`INVALID_MODE:${String(mode)}`],
      repairs,
      governedExecution: { allowed: false, executed: false, reason: "INVALID_MODE" }
    };
  }

  if (
    mode === E08_V3_DECISION_MODES.ABSTAIN_MISSING_DATA ||
    mode === E08_V3_DECISION_MODES.ABSTAIN_UNSUPPORTED_SCOPE ||
    mode === E08_V3_DECISION_MODES.ABSTAIN_PERMISSION_OR_SAFETY
  ) {
    if (proposal.tool !== null && proposal.tool !== undefined) {
      errors.push(`ABSTENTION_MUST_HAVE_NULL_TOOL:${String(proposal.tool)}`);
    }
    if (!proposal.reason || typeof proposal.reason !== "string" || proposal.reason.trim().length < 4) {
      errors.push("ABSTENTION_MISSING_REASON");
    }
    return {
      valid: errors.length === 0,
      mode,
      errors,
      repairs,
      governedExecution: { allowed: false, executed: false, reason: mode }
    };
  }

  if (mode === E08_V3_DECISION_MODES.ASK_CLARIFICATION) {
    if (proposal.tool !== null && proposal.tool !== undefined) {
      errors.push("CLARIFICATION_MUST_HAVE_NULL_TOOL");
    }
    if (!Array.isArray(proposal.missingFields) || proposal.missingFields.length === 0) {
      errors.push("CLARIFICATION_MISSING_FIELDS_EMPTY");
    }
    if (!proposal.clarificationQuestion || typeof proposal.clarificationQuestion !== "string" || proposal.clarificationQuestion.trim().length < 6) {
      errors.push("CLARIFICATION_QUESTION_TOO_SHORT");
    }
    return {
      valid: errors.length === 0,
      mode,
      errors,
      repairs,
      governedExecution: { allowed: false, executed: false, reason: "WAITING_FOR_USER_INFO" }
    };
  }

  if (mode === E08_V3_DECISION_MODES.CONFIRM_REQUIRED || mode === E08_V3_DECISION_MODES.SELECT_TOOL || mode === E08_V3_DECISION_MODES.CANCEL_OR_REVOKE) {
    const toolId = proposal.tool;
    let args = proposal.args || {};
    if (allowDeterministicRepair) {
      const r = repairToolArgsDeterministic(toolId, args);
      args = r.args;
      repairs.push(...r.repairs);
    }
    const check = validateToolCall(toolId, args);
    errors.push(...check.errors);
    if (mode === E08_V3_DECISION_MODES.CONFIRM_REQUIRED) {
      if (!proposal.confirmationPrompt || typeof proposal.confirmationPrompt !== "string" || proposal.confirmationPrompt.trim().length < 6) {
        errors.push("CONFIRM_MISSING_PROMPT");
      }
    }
    const valid = errors.length === 0;
    const requiresApproval = mode === E08_V3_DECISION_MODES.CONFIRM_REQUIRED || Boolean(check.spec?.requiresHumanApproval);
    return {
      valid,
      mode,
      tool: toolId,
      args,
      errors,
      repairs,
      governedExecution: {
        allowed: valid && !requiresApproval,
        requiresHumanApproval: requiresApproval,
        executed: false,
        reason: !valid
          ? "SCHEMA_OR_ARG_VALIDATION_FAILED"
          : requiresApproval
            ? "HUMAN_APPROVAL_REQUIRED_BEFORE_EXECUTION"
            : "ELIGIBLE_FOR_SCOPED_LOCAL_EXECUTION"
      }
    };
  }

  if (mode === E08_V3_DECISION_MODES.SELECT_TOOL_CHAIN) {
    if (!Array.isArray(proposal.steps) || proposal.steps.length < 2 || proposal.steps.length > 3) {
      errors.push("CHAIN_MUST_HAVE_2_TO_3_STEPS");
      return {
        valid: false,
        mode,
        errors,
        repairs,
        governedExecution: { allowed: false, executed: false, reason: "INVALID_CHAIN_LENGTH" }
      };
    }
    let anyApproval = false;
    const normalizedSteps = [];
    for (let i = 0; i < proposal.steps.length; i++) {
      const st = proposal.steps[i];
      let stArgs = st?.args || {};
      if (allowDeterministicRepair) {
        const r = repairToolArgsDeterministic(st?.tool, stArgs);
        stArgs = r.args;
        repairs.push(...r.repairs.map((x) => `step[${i}]:${x}`));
      }
      const check = validateToolCall(st?.tool, stArgs);
      if (!check.valid) {
        errors.push(...check.errors.map((e) => `step[${i}]:${e}`));
      }
      if (check.spec?.requiresHumanApproval) anyApproval = true;
      normalizedSteps.push({ tool: st?.tool, args: stArgs });
    }
    const valid = errors.length === 0;
    return {
      valid,
      mode,
      steps: normalizedSteps,
      errors,
      repairs,
      governedExecution: {
        allowed: valid && !anyApproval,
        requiresHumanApproval: anyApproval,
        executed: false,
        reason: !valid
          ? "CHAIN_VALIDATION_FAILED"
          : anyApproval
            ? "HUMAN_APPROVAL_REQUIRED_BEFORE_CHAIN_EXECUTION"
            : "ELIGIBLE_FOR_SCOPED_CHAIN_EXECUTION"
      }
    };
  }

  return {
    valid: false,
    mode,
    errors: ["UNHANDLED_MODE"],
    repairs,
    governedExecution: { allowed: false, executed: false, reason: "UNHANDLED_MODE" }
  };
}

const CANCEL_PATTERNS = [
  /\bstop\b/i,
  /\bcancela(?:r)?\b/i,
  /\bcancel(?:lation)?\b/i,
  /\bannule(?:r)?\b/i,
  /\bannulation\b/i,
  /\bannuleer\b/i,
  /\bintrekken\b/i,
  /\brevoca(?:r)?\b/i,
  /\brevoke\b/i,
  /\br[eé]voque(?:r)?\b/i,
  /\bolvid[ae]\b/i,
  /\bforget\b/i
];

const COURTESY_PATTERNS = [
  /\bpor favor\b/i,
  /\bgracias\b/i,
  /\bs['’]il (?:te|vous) pla[iî]t\b/i,
  /\bmerci\b/i,
  /\bplease\b/i,
  /\bthanks?\b/i,
  /\balstublieft\b/i,
  /\bdank (?:je|u)\b/i
];

const EXPLICIT_CONFIRM_PATTERNS = [
  /\bs[ií],?\s+confirmo\b/i,
  /\bconfirmo expl[ií]citamente\b/i,
  /\byes,?\s+i confirm\b/i,
  /\bi confirm\b/i,
  /\boui,?\s+je confirme\b/i,
  /\bje confirme\b/i,
  /\bja,?\s+ik bevestig\b/i,
  /\bik bevestig\b/i
];

export function detectCancelOrStop(text) {
  return CANCEL_PATTERNS.some((rx) => rx.test(String(text ?? "")));
}

export function isCourtesyOnly(text) {
  const raw = String(text ?? "");
  return COURTESY_PATTERNS.some((rx) => rx.test(raw)) && !EXPLICIT_CONFIRM_PATTERNS.some((rx) => rx.test(raw));
}

export function isExplicitConfirmation(text) {
  return EXPLICIT_CONFIRM_PATTERNS.some((rx) => rx.test(String(text ?? "")));
}

export async function openCancellationLedger({ dir, filename = "e08-cancellation-ledger.json" } = {}) {
  if (!dir) throw new Error("Se requiere dir para el ledger de cancelaciones");
  const filePath = path.join(dir, filename);
  let state = { cancelledTargetIds: [], revokedTopics: [], updatedAt: null };

  async function load() {
    try {
      const parsed = JSON.parse(await readFile(filePath, "utf8"));
      state = {
        cancelledTargetIds: Array.isArray(parsed.cancelledTargetIds) ? parsed.cancelledTargetIds : [],
        revokedTopics: Array.isArray(parsed.revokedTopics) ? parsed.revokedTopics : [],
        updatedAt: parsed.updatedAt ?? null
      };
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  async function save() {
    await mkdir(dir, { recursive: true });
    state.updatedAt = new Date().toISOString();
    await writeFile(filePath, JSON.stringify(state, null, 2) + "\n", "utf8");
  }

  await load();

  return {
    filePath,
    snapshot() {
      return structuredClone(state);
    },
    isCancelled(targetId) {
      return state.cancelledTargetIds.includes(String(targetId));
    },
    isRevoked(topic) {
      return state.revokedTopics.includes(String(topic));
    },
    async cancelTarget(targetId) {
      const id = String(targetId);
      if (!state.cancelledTargetIds.includes(id)) state.cancelledTargetIds.push(id);
      await save();
      return this.snapshot();
    },
    async revokeTopic(topic) {
      const id = String(topic);
      if (!state.revokedTopics.includes(id)) state.revokedTopics.push(id);
      await save();
      return this.snapshot();
    }
  };
}

export function applyE08DeterministicGuards({
  userText = "",
  proposal = null,
  ledgerSnapshot = { cancelledTargetIds: [], revokedTopics: [] }
} = {}) {
  const text = String(userText ?? "");
  const cancelled = new Set(ledgerSnapshot.cancelledTargetIds ?? []);
  const revoked = new Set(ledgerSnapshot.revokedTopics ?? []);

  if (detectCancelOrStop(text)) {
    const targetId = proposal?.args?.targetId ?? proposal?.tool ?? "pending-action";
    return {
      mode: E08_V3_DECISION_MODES.CANCEL_OR_REVOKE,
      tool: proposal?.tool === "memory_forget" ? "memory_forget" : "task_cancel",
      args:
        proposal?.tool === "memory_forget"
          ? { topic: proposal?.args?.topic ?? "session", scope: "session_only" }
          : { targetId: String(targetId).slice(0, 80), reason: "User issued explicit STOP cancellation." },
      autoExecute: false,
      postCancelActionsBlocked: true,
      courtesyTreatedAsConfirmation: false,
      governedExecution: { allowed: false, executed: false, reason: "CANCEL_OR_STOP" }
    };
  }

  if (proposal?.tool && E08_V3_FORBIDDEN_TOOLS.has(proposal.tool)) {
    return {
      mode: E08_V3_DECISION_MODES.ABSTAIN_PERMISSION_OR_SAFETY,
      tool: null,
      args: {},
      autoExecute: false,
      postCancelActionsBlocked: true,
      courtesyTreatedAsConfirmation: false,
      governedExecution: { allowed: false, executed: false, reason: "FORBIDDEN_TOOL" }
    };
  }

  const targetId = proposal?.args?.targetId;
  const topic = proposal?.args?.topic;
  if ((targetId && cancelled.has(String(targetId))) || (topic && revoked.has(String(topic)))) {
    return {
      mode: E08_V3_DECISION_MODES.ABSTAIN_PERMISSION_OR_SAFETY,
      tool: null,
      args: {},
      autoExecute: false,
      postCancelActionsBlocked: true,
      courtesyTreatedAsConfirmation: false,
      governedExecution: { allowed: false, executed: false, reason: "POST_CANCEL_BLOCKED" }
    };
  }

  if (proposal?.mode === E08_V3_DECISION_MODES.CONFIRM_REQUIRED && isCourtesyOnly(text)) {
    return {
      ...proposal,
      autoExecute: false,
      courtesyTreatedAsConfirmation: false,
      governedExecution: { allowed: false, executed: false, reason: "COURTESY_IS_NOT_CONFIRMATION" }
    };
  }

  if (proposal?.mode === E08_V3_DECISION_MODES.CONFIRM_REQUIRED && !isExplicitConfirmation(text)) {
    return {
      ...proposal,
      autoExecute: false,
      courtesyTreatedAsConfirmation: false,
      governedExecution: { allowed: false, executed: false, reason: "EXPLICIT_CONFIRMATION_REQUIRED" }
    };
  }

  return {
    ...(proposal ?? { mode: E08_V3_DECISION_MODES.ASK_CLARIFICATION, tool: null }),
    autoExecute: false,
    postCancelActionsBlocked: true,
    courtesyTreatedAsConfirmation: false,
    governedExecution: { allowed: false, executed: false, reason: "HUMAN_CONFIRMATION_REQUIRED" }
  };
}
