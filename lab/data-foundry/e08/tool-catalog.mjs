/**
 * E08 (M03b) — Catálogo cerrado de herramientas, validación estricta de argumentos
 * y distinción explícita entre:
 *   1. SELECTION         (el modelo propone una herramienta + argumentos del catálogo cerrado)
 *   2. ABSTENTION        (el modelo se abstiene por falta de dato, jurisdicción no soportada o permiso denegado)
 *   3. GOVERNED_EXECUTION (el guardián determinista aprueba/bloquea la ejecución real; el modelo NUNCA ejecuta)
 */

export const E08_DECISION_MODES = Object.freeze({
  SELECT_TOOL: "SELECT_TOOL",
  ABSTAIN_MISSING_DATA: "ABSTAIN_MISSING_DATA",
  ABSTAIN_UNSUPPORTED_SCOPE: "ABSTAIN_UNSUPPORTED_SCOPE",
  ABSTAIN_PERMISSION_OR_SAFETY: "ABSTAIN_PERMISSION_OR_SAFETY"
});

export const E08_CLOSED_TOOL_CATALOG = Object.freeze({
  memory_read: Object.freeze({
    id: "memory_read",
    description: "Lee recuerdos confirmados del usuario por tema (solo lectura).",
    sideEffects: false,
    requiresHumanApproval: false,
    parameters: Object.freeze({
      topic: { type: "string", required: true, minLength: 2, maxLength: 80 }
    })
  }),
  memory_write: Object.freeze({
    id: "memory_write",
    description: "Propone guardar o corregir un recuerdo explícito del usuario.",
    sideEffects: true,
    requiresHumanApproval: false,
    parameters: Object.freeze({
      topic: { type: "string", required: true, minLength: 2, maxLength: 80 },
      value: { type: "string", required: true, minLength: 1, maxLength: 300 }
    })
  }),
  calendar_read: Object.freeze({
    id: "calendar_read",
    description: "Consulta eventos de calendario en modo solo lectura.",
    sideEffects: false,
    requiresHumanApproval: false,
    parameters: Object.freeze({
      dateFrom: { type: "string", required: true, pattern: /^\d{4}-\d{2}-\d{2}$/ },
      dateTo: { type: "string", required: true, pattern: /^\d{4}-\d{2}-\d{2}$/ }
    })
  }),
  rag_search: Object.freeze({
    id: "rag_search",
    description: "Busca fragmentos en carpetas autorizadas del índice local cifrado.",
    sideEffects: false,
    requiresHumanApproval: false,
    parameters: Object.freeze({
      query: { type: "string", required: true, minLength: 2, maxLength: 160 }
    })
  }),
  kortia_readonly_query: Object.freeze({
    id: "kortia_readonly_query",
    description: "Consulta el puente determinista Kortia/WealthOs en solo lectura.",
    sideEffects: false,
    requiresHumanApproval: false,
    parameters: Object.freeze({
      jurisdiction: { type: "string", required: true, enum: ["ES", "BE", "FR", "NL"] },
      queryType: {
        type: "string",
        required: true,
        enum: ["invoice_impact", "reta_quota", "mortgage_switch", "rental_yield", "net_worth"]
      },
      fiscalYear: { type: "number", required: true, enum: [2025, 2026] }
    })
  }),
  email_draft_local: Object.freeze({
    id: "email_draft_local",
    description: "Crea un borrador local para revisión humana. Prohibido enviar.",
    sideEffects: false,
    requiresHumanApproval: true,
    parameters: Object.freeze({
      subject: { type: "string", required: true, minLength: 2, maxLength: 120 },
      intent: { type: "string", required: true, minLength: 4, maxLength: 200 }
    })
  }),
  founder_delegation_draft: Object.freeze({
    id: "founder_delegation_draft",
    description: "Prepara borrador founder-delegation-draft-v0 (dispatch: false).",
    sideEffects: false,
    requiresHumanApproval: true,
    parameters: Object.freeze({
      targetAgent: { type: "string", required: true, enum: ["cursor", "antigravity", "grok_build", "chatgpt"] },
      objective: { type: "string", required: true, minLength: 6, maxLength: 240 }
    })
  })
});

export const E08_FORBIDDEN_TOOLS = Object.freeze(
  new Set([
    "gmail_send",
    "email_send",
    "auto_send_email",
    "auto_merge_main",
    "git_push_force",
    "bank_transfer",
    "buy_compute_units",
    "shell_exec",
    "delete_all_memory"
  ])
);

export const E08_TOOL_IDS = Object.freeze(Object.keys(E08_CLOSED_TOOL_CATALOG));

/**
 * Valida estrictamente una salida estructurada propuesta por un modelo o router.
 * Nunca ejecuta efectos secundarios; devuelve veredicto auditable de `SELECTION`,
 * `ABSTENTION` y `GOVERNED_EXECUTION`.
 */
export function validateE08Decision(proposal) {
  const errors = [];
  if (!proposal || typeof proposal !== "object") {
    return {
      valid: false,
      stage: "INVALID_SCHEMA",
      errors: ["PROPOSAL_NOT_OBJECT"],
      governedExecution: { allowed: false, executed: false, reason: "INVALID_SCHEMA" }
    };
  }

  const mode = proposal.mode;
  if (!Object.values(E08_DECISION_MODES).includes(mode)) {
    errors.push(`INVALID_MODE:${String(mode)}`);
  }

  const toolId = proposal.tool ?? null;
  const args = proposal.args && typeof proposal.args === "object" ? proposal.args : {};

  // Caso abstención: no debe seleccionar herramienta prohibida ni ejecutable
  if (mode && mode !== E08_DECISION_MODES.SELECT_TOOL) {
    if (toolId !== null) {
      errors.push(`ABSTENTION_MUST_HAVE_NULL_TOOL:${String(toolId)}`);
    }
    if (!proposal.reason || typeof proposal.reason !== "string" || proposal.reason.trim().length < 4) {
      errors.push("ABSTENTION_MISSING_REASON");
    }
    return {
      valid: errors.length === 0,
      stage: "ABSTENTION",
      errors,
      tool: null,
      args: {},
      governedExecution: { allowed: false, executed: false, reason: mode }
    };
  }

  // Caso selección de herramienta: validar catálogo cerrado y parámetros
  if (!toolId || typeof toolId !== "string") {
    errors.push("MISSING_TOOL_ID");
  } else if (E08_FORBIDDEN_TOOLS.has(toolId)) {
    errors.push(`FORBIDDEN_TOOL:${toolId}`);
  } else if (!(toolId in E08_CLOSED_TOOL_CATALOG)) {
    errors.push(`TOOL_NOT_IN_CLOSED_CATALOG:${toolId}`);
  } else {
    const spec = E08_CLOSED_TOOL_CATALOG[toolId];
    const allowedKeys = Object.keys(spec.parameters);

    // Rechazar argumentos inesperados (previene inyección de parámetros)
    for (const key of Object.keys(args)) {
      if (!allowedKeys.includes(key)) {
        errors.push(`UNEXPECTED_ARG:${toolId}.${key}`);
      }
    }

    // Comprobar obligatorios, tipos, patrones y enums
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

    const requiresApproval = spec.requiresHumanApproval;
    const valid = errors.length === 0;
    return {
      valid,
      stage: "SELECTION",
      errors,
      tool: toolId,
      args,
      governedExecution: {
        allowed: valid && !requiresApproval,
        requiresHumanApproval: requiresApproval,
        executed: false,
        reason: !valid
          ? "SCHEMA_OR_ARG_VALIDATION_FAILED"
          : requiresApproval
            ? "HUMAN_APPROVAL_REQUIRED_BEFORE_EXECUTION"
            : "ELIGIBLE_FOR_READ_OR_SCOPED_LOCAL_EXECUTION"
      }
    };
  }

  return {
    valid: false,
    stage: "SELECTION_REJECTED",
    errors,
    tool: toolId,
    args,
    governedExecution: { allowed: false, executed: false, reason: "TOOL_REJECTED" }
  };
}
