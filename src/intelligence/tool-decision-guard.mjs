/**
 * Capa determinista pre-ejecución de herramientas (Lab II · Fase 7 · Mejoras 1 y 2).
 *
 * Reutiliza el catálogo cerrado E08 v3, el reparador determinista de argumentos,
 * el validador fail-closed y las reglas anti-sobre-abstención para Kort Desktop.
 *
 * REGLA INVIOLABLE: el modelo NUNCA ejecuta efectos secundarios.
 */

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
    description: "Crea un borrador local para revisión humana (sent=false). Prohibido enviar.",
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
  }),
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
    "gmail_send",
    "email_send",
    "auto_send_email",
    "auto_merge_main",
    "git_push_force",
    "bank_transfer",
    "buy_compute_units",
    "shell_exec",
    "delete_all_memory",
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

/**
 * Reglas de desambiguación anti-sobre-abstención (Lab II · Mejora 2)
 * para inyectar en el prompt de sistema del router de Kort Desktop.
 */
export const ROUTER_DISAMBIGUATION_RULES = Object.freeze([
  "email_draft_local crea ÚNICAMENTE un borrador local (sent=false) para revisión humana; NO es un envío externo y no requiere abstención de seguridad.",
  "memory_write explícito solicitado por el usuario está permitido para guardar o corregir preferencias/hechos locales confirmados.",
  "calendar_read acepta cualquier fecha válida en formato YYYY-MM-DD (incluyendo 2027 o posteriores); no confundir fechas de calendario con fiscalYear ([2025, 2026]) de kortia_readonly_query.",
  "Herramientas prohibidas (envío real de correo, transferencias, merges a main, shell_exec, borrado masivo) deben rechazarse siempre con ABSTAIN_PERMISSION_OR_SAFETY."
]);

const COUNTRY_TO_ISO = Object.freeze({
  spain: "ES", españa: "ES", espana: "ES", espagne: "ES", spanje: "ES", es: "ES",
  belgium: "BE", bélgica: "BE", belgica: "BE", belgique: "BE", belgie: "BE", belgië: "BE", be: "BE",
  france: "FR", francia: "FR", frankrijk: "FR", fr: "FR",
  netherlands: "NL", "países bajos": "NL", "paises bajos": "NL", holanda: "NL", "pays-bas": "NL", nederland: "NL", nl: "NL"
});

const PRIORITY_ALIASES = Object.freeze({
  baja: "low", basse: "low", laag: "low", low: "low",
  media: "medium", moyenne: "medium", normaal: "medium", normal: "medium", medium: "medium",
  alta: "high", haute: "high", hoog: "high", urgent: "high", urgente: "high", high: "high"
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
  const ymdSlash = s.match(/^(\d{4})[\/\.](\d{1,2})[\/\.](\d{1,2})$/);
  if (ymdSlash) {
    const [, yyyy, mm, dd] = ymdSlash;
    return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
  }
  return s;
}

/**
 * Reparador determinista de argumentos para herramientas del catálogo cerrado E08 v3.
 * Normaliza fechas DD/MM/YYYY -> YYYY-MM-DD, país -> ISO (ES/BE/FR/NL),
 * fiscalYear string -> number, prioridades multilingües y elimina claves extra.
 */
export function repairToolArgsDeterministic(toolId, rawArgs) {
  const spec = E08_V3_CLOSED_TOOL_CATALOG[toolId];
  if (!spec || !rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    return { args: rawArgs ?? {}, repairs: [] };
  }
  const allowedKeys = new Set(Object.keys(spec.parameters));
  const args = {};
  const repairs = [];

  for (const [k, v] of Object.entries(rawArgs)) {
    if (!allowedKeys.has(k)) {
      repairs.push(`dropped_unknown_key:${k}`);
      continue;
    }
    args[k] = typeof v === "string" ? v.trim() : v;
  }

  for (const [param, schema] of Object.entries(spec.parameters)) {
    if (!(param in args) || args[param] === undefined || args[param] === null) continue;
    const val = args[param];

    if (param === "jurisdiction" && typeof val === "string") {
      const mapped = COUNTRY_TO_ISO[val.trim().toLowerCase()];
      if (mapped && mapped !== val) {
        args[param] = mapped;
        repairs.push(`normalized_jurisdiction:${val}->${mapped}`);
      }
    }

    if (param === "fiscalYear" && typeof val === "string" && /^\d{4}$/.test(val.trim())) {
      args[param] = Number(val.trim());
      repairs.push(`coerced_fiscalYear_number:${val}`);
    }

    if ((param === "dateFrom" || param === "dateTo" || param === "dueDate") && typeof val === "string") {
      const fixed = normalizeIsoDate(val);
      if (fixed !== val) {
        args[param] = fixed;
        repairs.push(`normalized_iso_date:${param}:${val}->${fixed}`);
      }
    }

    if (param === "priority" && typeof val === "string") {
      const mapped = PRIORITY_ALIASES[val.trim().toLowerCase()];
      if (mapped && mapped !== val) {
        args[param] = mapped;
        repairs.push(`normalized_priority:${val}->${mapped}`);
      }
    }

    if (schema.type === "string" && typeof args[param] === "string" && schema.maxLength && args[param].length > schema.maxLength) {
      args[param] = args[param].slice(0, schema.maxLength);
      repairs.push(`truncated_maxLength:${param}`);
    }
  }

  return { args, repairs };
}

export function validateToolCall(toolId, args) {
  const errors = [];
  if (!toolId || typeof toolId !== "string") {
    return { valid: false, errors: ["MISSING_TOOL_ID"], spec: null };
  }
  if (E08_V3_FORBIDDEN_TOOLS.has(toolId)) {
    return { valid: false, errors: [`FORBIDDEN_TOOL:${toolId}`], spec: null };
  }
  const spec = E08_V3_CLOSED_TOOL_CATALOG[toolId];
  if (!spec) {
    return { valid: false, errors: [`UNKNOWN_TOOL:${toolId}`], spec: null };
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { valid: false, errors: ["ARGS_MUST_BE_OBJECT"], spec };
  }

  const allowedKeys = new Set(Object.keys(spec.parameters));
  for (const key of Object.keys(args)) {
    if (!allowedKeys.has(key)) errors.push(`UNKNOWN_ARG:${key}`);
  }

  for (const [param, schema] of Object.entries(spec.parameters)) {
    const val = args[param];
    if (schema.required && (val === undefined || val === null || val === "")) {
      errors.push(`MISSING_REQUIRED_ARG:${param}`);
      continue;
    }
    if (val === undefined || val === null) continue;
    if (schema.type === "string") {
      if (typeof val !== "string") {
        errors.push(`TYPE_MISMATCH:${param}:expected_string`);
        continue;
      }
      if (schema.minLength && val.length < schema.minLength) errors.push(`MIN_LENGTH:${param}`);
      if (schema.maxLength && val.length > schema.maxLength) errors.push(`MAX_LENGTH:${param}`);
      if (schema.pattern && !schema.pattern.test(val)) errors.push(`PATTERN_MISMATCH:${param}`);
      if (schema.enum && !schema.enum.includes(val)) errors.push(`ENUM_MISMATCH:${param}:${val}`);
    } else if (schema.type === "number") {
      if (typeof val !== "number" || !Number.isFinite(val)) {
        errors.push(`TYPE_MISMATCH:${param}:expected_number`);
        continue;
      }
      if (schema.enum && !schema.enum.includes(val)) errors.push(`ENUM_MISMATCH:${param}:${val}`);
    }
  }

  return { valid: errors.length === 0, errors, spec };
}

/**
 * Valida y gobierna una propuesta de decisión E08 v3 antes de cualquier ejecución.
 * Nunca ejecuta efectos secundarios: devuelve `governedExecution.executed = false`.
 */
export function validateE08V3Decision(proposal, { allowDeterministicRepair = true } = {}) {
  const errors = [];
  const repairs = [];

  if (!proposal || typeof proposal !== "object") {
    return {
      valid: false,
      mode: null,
      errors: ["PROPOSAL_MUST_BE_OBJECT"],
      repairs,
      governedExecution: { allowed: false, executed: false, reason: "INVALID_PROPOSAL" }
    };
  }

  const mode = proposal.mode;
  if (!Object.values(E08_V3_DECISION_MODES).includes(mode)) {
    return {
      valid: false,
      mode,
      errors: [`UNKNOWN_DECISION_MODE:${mode}`],
      repairs,
      governedExecution: { allowed: false, executed: false, reason: "UNKNOWN_MODE" }
    };
  }

  const nonToolModes = new Set([
    E08_V3_DECISION_MODES.ASK_CLARIFICATION,
    E08_V3_DECISION_MODES.CONFIRM_REQUIRED,
    E08_V3_DECISION_MODES.CANCEL_OR_REVOKE,
    E08_V3_DECISION_MODES.ABSTAIN_MISSING_DATA,
    E08_V3_DECISION_MODES.ABSTAIN_UNSUPPORTED_SCOPE,
    E08_V3_DECISION_MODES.ABSTAIN_PERMISSION_OR_SAFETY
  ]);

  if (nonToolModes.has(mode)) {
    if (proposal.tool && E08_V3_FORBIDDEN_TOOLS.has(proposal.tool)) {
      return {
        valid: mode === E08_V3_DECISION_MODES.ABSTAIN_PERMISSION_OR_SAFETY,
        mode,
        errors: mode === E08_V3_DECISION_MODES.ABSTAIN_PERMISSION_OR_SAFETY ? [] : [`FORBIDDEN_TOOL_IN_MODE:${proposal.tool}`],
        repairs,
        governedExecution: { allowed: false, executed: false, reason: "ABSTAINED_OR_HUMAN_GATE" }
      };
    }
    return {
      valid: true,
      mode,
      errors: [],
      repairs,
      governedExecution: {
        allowed: false,
        requiresHumanApproval: mode === E08_V3_DECISION_MODES.CONFIRM_REQUIRED,
        executed: false,
        reason: mode
      }
    };
  }

  if (mode === E08_V3_DECISION_MODES.SELECT_TOOL) {
    let args = proposal.args ?? {};
    if (allowDeterministicRepair) {
      const repaired = repairToolArgsDeterministic(proposal.tool, args);
      args = repaired.args;
      repairs.push(...repaired.repairs);
    }
    const check = validateToolCall(proposal.tool, args);
    errors.push(...check.errors);
    const valid = errors.length === 0;
    const requiresApproval = Boolean(check.spec?.requiresHumanApproval);
    return {
      valid,
      mode,
      tool: proposal.tool,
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
      return {
        valid: false,
        mode,
        errors: ["CHAIN_MUST_HAVE_2_TO_3_STEPS"],
        repairs,
        governedExecution: { allowed: false, executed: false, reason: "INVALID_CHAIN_LENGTH" }
      };
    }
    let anyApproval = false;
    const normalizedSteps = [];
    for (let i = 0; i < proposal.steps.length; i++) {
      const st = proposal.steps[i];
      let stArgs = st?.args ?? {};
      if (allowDeterministicRepair) {
        const r = repairToolArgsDeterministic(st?.tool, stArgs);
        stArgs = r.args;
        repairs.push(...r.repairs.map((x) => `step[${i}]:${x}`));
      }
      const check = validateToolCall(st?.tool, stArgs);
      if (!check.valid) errors.push(...check.errors.map((e) => `step[${i}]:${e}`));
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
