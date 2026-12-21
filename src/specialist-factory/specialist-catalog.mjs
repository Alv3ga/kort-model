/**
 * Catálogo de dominios especialistas LL20.
 *
 * Fase de consolidación (Founder, 21 dic 2026): solo dos especialidades
 * activas. Los otros seis dominios quedan como hoja de ruta ligera
 * (`status: "roadmap_deferred"`) sin datasets pesados.
 *
 * Reutiliza el registro LL04 y no crea un segundo inventario de motores.
 */

import {
  DAILY_BASELINE_ENGINE_ID,
  DETERMINISTIC_ENGINE_ID,
  ENGINE_FAMILY
} from "../master/dynamic-engine-registry.mjs";

export const LL20_SCHEMA_VERSION = "ll20.specialist.factory.v1";
export const LL20_CATALOG_VERSION = "ll20.specialist.catalog.v2";
export const LL20_SYNTHETIC_MARKER = "SYNTHETIC_LIFE_LAB";
export const LL20_FOUNDER_GATE = "REQUIRED";
export const LL20_LANGUAGES = Object.freeze(["es", "en", "fr", "nl"]);
export const LL20_DOCUMENT_JURISDICTIONS = Object.freeze(["ES", "BE", "FR", "NL"]);
export const LL20_EOS_TOKEN = "<|im_end|>";
export const LL20_SPLITS = Object.freeze(["train", "val", "blind_candidate"]);

export const DOMAIN_STATUS = Object.freeze({
  ACTIVE: "active",
  ROADMAP_DEFERRED: "roadmap_deferred"
});

export const ACTIVE_SPECIALIST_IDS = Object.freeze([
  "compact_multilingual_tool_calling",
  "multilingual_document_extraction"
]);

export const ROADMAP_DEFERRED_DOMAIN_IDS = Object.freeze([
  "memory",
  "planning",
  "tax",
  "finance",
  "proactivity",
  "governed_desktop_control"
]);

export const SPECIALIST_DOMAIN_IDS = Object.freeze([
  ...ACTIVE_SPECIALIST_IDS,
  ...ROADMAP_DEFERRED_DOMAIN_IDS
]);

export const TRAINING_DECISIONS = Object.freeze({
  DO_NOT_TRAIN_USE_DETERMINISTIC: "DO_NOT_TRAIN_USE_DETERMINISTIC",
  DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG: "DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG",
  TRAINING_JUSTIFIED_PILOT: "TRAINING_JUSTIFIED_PILOT"
});

export const GENERATIVE_ALLOWED_ROLES = Object.freeze([
  "classification",
  "extraction",
  "explanation"
]);

export const GENERATIVE_FORBIDDEN_NUMERIC_ROLES = Object.freeze([
  "numeric_calculation",
  "tax_computation",
  "balance_computation",
  "invoice_math"
]);

export const TAX_FINANCE_GENERATIVE_INVARIANT = Object.freeze({
  domains: Object.freeze(["tax", "finance"]),
  generative_allowed_roles: GENERATIVE_ALLOWED_ROLES,
  generative_forbidden_roles: GENERATIVE_FORBIDDEN_NUMERIC_ROLES,
  calculations: "deterministic_verifiable_engines_only",
  calculation_engine_id: DETERMINISTIC_ENGINE_ID,
  llm_is_numeric_source: false
});

function freezeDomain(entry) {
  return Object.freeze({
    ...entry,
    capabilities: Object.freeze([...(entry.capabilities ?? [])]),
    languages: Object.freeze([...(entry.languages ?? LL20_LANGUAGES)]),
    jurisdictions: Object.freeze([...(entry.jurisdictions ?? [])]),
    preferred_engines: Object.freeze([...(entry.preferred_engines ?? [])]),
    evidence_refs: Object.freeze([...(entry.evidence_refs ?? [])]),
    generative_allowed_roles: Object.freeze([...(entry.generative_allowed_roles ?? GENERATIVE_ALLOWED_ROLES)]),
    numeric_calculation: entry.numeric_calculation === true,
    always_defer_numeric_to_deterministic: entry.always_defer_numeric_to_deterministic === true,
    generates_heavy_dataset: entry.status === DOMAIN_STATUS.ACTIVE,
    founder_gate: LL20_FOUNDER_GATE,
    synthetic_marker: LL20_SYNTHETIC_MARKER
  });
}

export const SPECIALIST_DOMAIN_CATALOG = Object.freeze([
  freezeDomain({
    id: "compact_multilingual_tool_calling",
    title: "Tool-calling compacto multilingüe",
    status: DOMAIN_STATUS.ACTIVE,
    capabilities: [
      "compact_tool_selection",
      "closed_catalog_args",
      "es_en_fr_nl_parity",
      "permission_and_abstention"
    ],
    languages: LL20_LANGUAGES,
    preferred_engines: [ENGINE_FAMILY.BASE_LLM_FULL_PROMPT],
    default_engine_id: DAILY_BASELINE_ENGINE_ID,
    numeric_calculation: false,
    always_defer_numeric_to_deterministic: false,
    evidence_refs: [
      "lab/data-foundry/e08/results/e08-live-ollama-acer-v1.json",
      "lab/data-foundry/e08/v3/tool-catalog-v3.mjs"
    ],
    notes:
      "Especialidad activa. E08 live con prompt cerrado: toolSelection 57.1 %. El objetivo es JSON compacto del catálogo E08 v3, EOS limpio y 0 ejecución autónoma."
  }),
  freezeDomain({
    id: "multilingual_document_extraction",
    title: "Extracción documental multilingüe",
    status: DOMAIN_STATUS.ACTIVE,
    capabilities: [
      "classification",
      "field_extraction",
      "jurisdiction_es_be_fr_nl",
      "chaos_abstention"
    ],
    languages: LL20_LANGUAGES,
    jurisdictions: LL20_DOCUMENT_JURISDICTIONS,
    preferred_engines: [ENGINE_FAMILY.DOCUMENT_VISION, ENGINE_FAMILY.DETERMINISTIC_ENGINE],
    default_engine_id: DETERMINISTIC_ENGINE_ID,
    numeric_calculation: true,
    always_defer_numeric_to_deterministic: true,
    generative_allowed_roles: ["classification", "extraction", "explanation"],
    evidence_refs: [
      "docs/foundry/KORT_M03E_BASELINE_CPU.md",
      "docs/foundry/KORT_M03E_P1_E13_E16_CPU.md",
      "src/intelligence/document-intelligence.mjs"
    ],
    notes:
      "Especialidad activa. Extrae y clasifica documentos ES/BE/FR/NL. Los importes se validan siempre en el motor determinista; el modelo no inventa cifras."
  }),
  freezeDomain({
    id: "memory",
    title: "Memoria longitudinal",
    status: DOMAIN_STATUS.ROADMAP_DEFERRED,
    capabilities: ["family_personal_recall", "contradiction_resolution"],
    preferred_engines: [ENGINE_FAMILY.BASE_LLM_FULL_PROMPT],
    default_engine_id: DAILY_BASELINE_ENGINE_ID,
    numeric_calculation: false,
    always_defer_numeric_to_deterministic: false,
    evidence_refs: ["lab/data-foundry/e09-e12/results/e09-eval-v2.json"],
    notes: "Hoja de ruta. E09/V5 cierran el hueco con memoria persistente + prompt; no se genera dataset pesado en esta fase."
  }),
  freezeDomain({
    id: "planning",
    title: "Planificación",
    status: DOMAIN_STATUS.ROADMAP_DEFERRED,
    capabilities: ["multi_step_tasks", "obligations", "deadlines"],
    preferred_engines: [ENGINE_FAMILY.BASE_LLM_FULL_PROMPT],
    default_engine_id: DAILY_BASELINE_ENGINE_ID,
    numeric_calculation: false,
    always_defer_numeric_to_deterministic: false,
    evidence_refs: ["lab/data-foundry/e09-e12/results/e12-eval-v2.json"],
    notes: "Hoja de ruta. E12 v2 referencePassRate 100 %. Sin dataset pesado en esta fase."
  }),
  freezeDomain({
    id: "tax",
    title: "Fiscalidad",
    status: DOMAIN_STATUS.ROADMAP_DEFERRED,
    capabilities: ["classification", "extraction", "explanation", "workflow_routing"],
    preferred_engines: [ENGINE_FAMILY.DETERMINISTIC_ENGINE],
    default_engine_id: DETERMINISTIC_ENGINE_ID,
    numeric_calculation: true,
    always_defer_numeric_to_deterministic: true,
    generative_allowed_roles: ["classification", "extraction", "explanation"],
    evidence_refs: [
      "docs/foundry/KORT_E07_FINAL_REPORT.md",
      "src/master/dynamic-engine-registry.mjs"
    ],
    notes:
      "Hoja de ruta. Los modelos generativos solo clasifican, extraen y explican. Todo cálculo fiscal permanece en motores deterministas verificables."
  }),
  freezeDomain({
    id: "finance",
    title: "Finanzas",
    status: DOMAIN_STATUS.ROADMAP_DEFERRED,
    capabilities: ["classification", "extraction", "explanation", "cashflow_narrative"],
    preferred_engines: [ENGINE_FAMILY.DETERMINISTIC_ENGINE],
    default_engine_id: DETERMINISTIC_ENGINE_ID,
    numeric_calculation: true,
    always_defer_numeric_to_deterministic: true,
    generative_allowed_roles: ["classification", "extraction", "explanation"],
    evidence_refs: ["src/finance-brief.mjs", "docs/foundry/KORT_E07_FINAL_REPORT.md"],
    notes:
      "Hoja de ruta. Los modelos generativos solo clasifican, extraen y explican. Cashflow, liquidez y patrimonio se calculan con createFinanceBrief / motor determinista."
  }),
  freezeDomain({
    id: "proactivity",
    title: "Proactividad",
    status: DOMAIN_STATUS.ROADMAP_DEFERRED,
    capabilities: ["when_to_alert", "when_to_ask", "when_to_stay_silent"],
    preferred_engines: [ENGINE_FAMILY.DETERMINISTIC_ENGINE],
    default_engine_id: "proactivity-gate",
    numeric_calculation: false,
    always_defer_numeric_to_deterministic: false,
    evidence_refs: ["lab/data-foundry/e09-e12/results/e10-eval-v2.json"],
    notes: "Hoja de ruta. E10 v2: 100 % con puerta determinista. Sin dataset pesado en esta fase."
  }),
  freezeDomain({
    id: "governed_desktop_control",
    title: "Control de escritorio gobernado",
    status: DOMAIN_STATUS.ROADMAP_DEFERRED,
    capabilities: ["permission_gated_actions", "cancellations", "revocations"],
    preferred_engines: [ENGINE_FAMILY.BASE_LLM_FULL_PROMPT],
    default_engine_id: DAILY_BASELINE_ENGINE_ID,
    numeric_calculation: false,
    always_defer_numeric_to_deterministic: false,
    evidence_refs: ["src/personal-assistant/desktop-bridge/nl-resolver.mjs"],
    notes: "Hoja de ruta. El control de escritorio sigue permission-gated; no se genera dataset pesado en esta fase."
  })
]);

const DOMAIN_BY_ID = new Map(SPECIALIST_DOMAIN_CATALOG.map((domain) => [domain.id, domain]));

export class SpecialistCatalogError extends Error {
  constructor(message, code = "SPECIALIST_CATALOG_FAIL_CLOSED") {
    super(message);
    this.name = "SpecialistCatalogError";
    this.code = code;
    this.failClosed = true;
  }
}

function failClosed(message, code) {
  throw new SpecialistCatalogError(`${message} (fail-closed)`, code);
}

export function listSpecialistDomains() {
  return SPECIALIST_DOMAIN_CATALOG.map((domain) => domain);
}

export function listActiveSpecialistDomains() {
  return SPECIALIST_DOMAIN_CATALOG.filter((domain) => domain.status === DOMAIN_STATUS.ACTIVE);
}

export function listRoadmapDeferredDomains() {
  return SPECIALIST_DOMAIN_CATALOG.filter((domain) => domain.status === DOMAIN_STATUS.ROADMAP_DEFERRED);
}

export function getSpecialistDomain(domainId) {
  const id = String(domainId ?? "").trim();
  const domain = DOMAIN_BY_ID.get(id);
  if (!domain) {
    failClosed(`dominio especialista desconocido: ${id || "(vacío)"}`, "UNKNOWN_SPECIALIST_DOMAIN");
  }
  return domain;
}

export function isActiveSpecialistDomain(domainId) {
  return getSpecialistDomain(domainId).status === DOMAIN_STATUS.ACTIVE;
}

export function isNumericSpecialistDomain(domainId) {
  return getSpecialistDomain(domainId).always_defer_numeric_to_deterministic === true;
}

export function assertTaxFinanceGenerativeInvariant(domainOrPayload = null) {
  const invariant = TAX_FINANCE_GENERATIVE_INVARIANT;
  if (invariant.llm_is_numeric_source !== false) {
    failClosed("el LLM no puede ser fuente numérica", "LLM_NUMERIC_SOURCE_FORBIDDEN");
  }
  if (invariant.calculations !== "deterministic_verifiable_engines_only") {
    failClosed("los cálculos deben permanecer en motores deterministas", "DETERMINISTIC_CALCULATION_REQUIRED");
  }

  const targets = domainOrPayload
    ? [typeof domainOrPayload === "string" ? getSpecialistDomain(domainOrPayload) : domainOrPayload]
    : [getSpecialistDomain("tax"), getSpecialistDomain("finance")];

  for (const target of targets) {
    const id = target.id ?? target.domain;
    if (id !== "tax" && id !== "finance") continue;
    const roles = target.generative_allowed_roles ?? [];
    for (const role of roles) {
      if (!GENERATIVE_ALLOWED_ROLES.includes(role)) {
        failClosed(`${id} autoriza un rol generativo no permitido: ${role}`, "GENERATIVE_ROLE_FORBIDDEN");
      }
    }
    for (const forbidden of GENERATIVE_FORBIDDEN_NUMERIC_ROLES) {
      if (roles.includes(forbidden)) {
        failClosed(`${id} no puede autorizar ${forbidden} a un modelo generativo`, "GENERATIVE_CALCULATION_FORBIDDEN");
      }
    }
    if (target.always_defer_numeric_to_deterministic !== true) {
      failClosed(`${id} debe diferir cálculos al motor determinista`, "NUMERIC_DEFER_REQUIRED");
    }
    if (target.llm_is_numeric_source === true) {
      failClosed(`${id} declara al LLM como fuente numérica`, "LLM_NUMERIC_SOURCE_FORBIDDEN");
    }
  }
  return true;
}

export function assertCatalogCoverage() {
  if (SPECIALIST_DOMAIN_CATALOG.length !== 8) {
    failClosed("el catálogo LL20 debe cubrir exactamente 8 dominios", "CATALOG_DOMAIN_COUNT");
  }
  if (ACTIVE_SPECIALIST_IDS.length !== 2) {
    failClosed("la fase actual autoriza exactamente 2 especialidades activas", "ACTIVE_SPECIALIST_COUNT");
  }
  if (ROADMAP_DEFERRED_DOMAIN_IDS.length !== 6) {
    failClosed("deben quedar 6 dominios en roadmap_deferred", "ROADMAP_DOMAIN_COUNT");
  }
  for (const id of SPECIALIST_DOMAIN_IDS) {
    getSpecialistDomain(id);
  }
  for (const domain of SPECIALIST_DOMAIN_CATALOG) {
    if (domain.founder_gate !== LL20_FOUNDER_GATE) {
      failClosed(`founder_gate ausente en ${domain.id}`, "FOUNDER_GATE_REQUIRED");
    }
    if (domain.synthetic_marker !== LL20_SYNTHETIC_MARKER) {
      failClosed(`marca sintética ausente en ${domain.id}`, "SYNTHETIC_MARKER_REQUIRED");
    }
    if (ACTIVE_SPECIALIST_IDS.includes(domain.id) && domain.status !== DOMAIN_STATUS.ACTIVE) {
      failClosed(`${domain.id} debe estar active`, "ACTIVE_STATUS_REQUIRED");
    }
    if (ROADMAP_DEFERRED_DOMAIN_IDS.includes(domain.id)) {
      if (domain.status !== DOMAIN_STATUS.ROADMAP_DEFERRED) {
        failClosed(`${domain.id} debe estar roadmap_deferred`, "ROADMAP_STATUS_REQUIRED");
      }
      if (domain.generates_heavy_dataset !== false) {
        failClosed(`${domain.id} no puede generar dataset pesado`, "HEAVY_DATASET_FORBIDDEN");
      }
    }
  }
  const tool = getSpecialistDomain("compact_multilingual_tool_calling");
  if (tool.languages.join(",") !== "es,en,fr,nl") {
    failClosed("tool-calling debe cubrir ES/EN/FR/NL", "TOOL_LANGUAGE_COVERAGE");
  }
  const docs = getSpecialistDomain("multilingual_document_extraction");
  if (docs.jurisdictions.join(",") !== "ES,BE,FR,NL") {
    failClosed("extracción documental debe cubrir ES/BE/FR/NL", "DOCUMENT_JURISDICTION_COVERAGE");
  }
  assertTaxFinanceGenerativeInvariant();
  return true;
}
