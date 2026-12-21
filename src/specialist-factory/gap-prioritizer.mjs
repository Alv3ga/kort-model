/**
 * Puerta de entrenamiento guiada por carencias verificadas (LL20).
 *
 * Solo las dos especialidades activas pueden optar a piloto.
 * Los dominios roadmap_deferred no generan entrenamiento.
 * Tax/finance: el generativo clasifica, extrae y explica; el cálculo es determinista.
 * Nunca se lanzan trabajos GPU. Founder conserva la promoción.
 */

import {
  DAILY_BASELINE_ENGINE_ID,
  DETERMINISTIC_ENGINE_ID,
  isFiscalNumericTask,
  selectEngineForTask
} from "../master/dynamic-engine-registry.mjs";
import {
  ACTIVE_SPECIALIST_IDS,
  DOMAIN_STATUS,
  LL20_FOUNDER_GATE,
  LL20_SYNTHETIC_MARKER,
  ROADMAP_DEFERRED_DOMAIN_IDS,
  SPECIALIST_DOMAIN_IDS,
  TAX_FINANCE_GENERATIVE_INVARIANT,
  TRAINING_DECISIONS,
  assertCatalogCoverage,
  assertTaxFinanceGenerativeInvariant,
  getSpecialistDomain,
  isNumericSpecialistDomain
} from "./specialist-catalog.mjs";

export const MAX_CONCURRENT_PILOTS = 2;
export const MIN_VERIFIED_GAP = 0.12;
export const DETERMINISTIC_SUFFICIENCY = 0.95;
export const PROMPT_RAG_SUFFICIENCY = 0.9;

export const VERIFIED_DOMAIN_METRICS = Object.freeze({
  compact_multilingual_tool_calling: Object.freeze({
    domain: "compact_multilingual_tool_calling",
    verified: true,
    numeric_calculation: false,
    scores: Object.freeze({
      deterministic_engine: 0.571,
      base_full_prompt: 0.571,
      rag: 0.571
    }),
    evidence_refs: Object.freeze([
      "lab/data-foundry/e08/results/e08-live-ollama-acer-v1.json#toolSelection-57.1",
      "lab/data-foundry/e08/results/e08-live-ollama-acer-v1.json#corrected_prompt_raw-65.4"
    ]),
    notes:
      "E08 live: toolSelection 57.1 % incluso con prompt cerrado e híbrido. Hueco verificado en tool-calling compacto ES/EN/FR/NL."
  }),
  multilingual_document_extraction: Object.freeze({
    domain: "multilingual_document_extraction",
    verified: true,
    numeric_calculation: false,
    scores: Object.freeze({
      deterministic_engine: 0.5229,
      base_full_prompt: 0.48,
      rag: 0.5229
    }),
    evidence_refs: Object.freeze([
      "docs/foundry/KORT_M03E_P1_E13_E16_CPU.md#adverso-campo-0.5229",
      "docs/foundry/KORT_M03E_BASELINE_CPU.md#f1-macro-1.0000"
    ]),
    notes:
      "M03e-P0 cubre el corpus limpio (F1 1.0). M03e-P1 adverso deja exactitud de campo 0.5229: hueco verificado de extracción documental."
  }),
  memory: Object.freeze({
    domain: "memory",
    verified: true,
    numeric_calculation: false,
    scores: Object.freeze({ deterministic_engine: 1, base_full_prompt: 0.333, rag: 1 }),
    evidence_refs: Object.freeze(["lab/data-foundry/e09-e12/results/e09-eval-v2.json"]),
    notes: "Roadmap deferred. E09/V5 cierran memoria con persistencia + prompt."
  }),
  planning: Object.freeze({
    domain: "planning",
    verified: true,
    numeric_calculation: false,
    scores: Object.freeze({ deterministic_engine: 1, base_full_prompt: 1, rag: 1 }),
    evidence_refs: Object.freeze(["lab/data-foundry/e09-e12/results/e12-eval-v2.json"]),
    notes: "Roadmap deferred. E12 v2 al 100 %."
  }),
  tax: Object.freeze({
    domain: "tax",
    verified: true,
    numeric_calculation: true,
    scores: Object.freeze({ deterministic_engine: 0.958, base_full_prompt: 0.125, rag: 0.4 }),
    evidence_refs: Object.freeze(["docs/foundry/KORT_E07_FINAL_REPORT.md#A-deterministic-23-24"]),
    notes: "Roadmap deferred. Cálculo fiscal solo en motor determinista; el generativo explica."
  }),
  finance: Object.freeze({
    domain: "finance",
    verified: true,
    numeric_calculation: true,
    scores: Object.freeze({ deterministic_engine: 1, base_full_prompt: 0.667, rag: 1 }),
    evidence_refs: Object.freeze(["src/finance-brief.mjs"]),
    notes: "Roadmap deferred. Cálculo financiero solo en createFinanceBrief / motor determinista."
  }),
  proactivity: Object.freeze({
    domain: "proactivity",
    verified: true,
    numeric_calculation: false,
    scores: Object.freeze({ deterministic_engine: 1, base_full_prompt: 0.7, rag: 0.85 }),
    evidence_refs: Object.freeze(["lab/data-foundry/e09-e12/results/e10-eval-v2.json"]),
    notes: "Roadmap deferred. E10 determinista al 100 %."
  }),
  governed_desktop_control: Object.freeze({
    domain: "governed_desktop_control",
    verified: true,
    numeric_calculation: false,
    scores: Object.freeze({ deterministic_engine: 0.571, base_full_prompt: 0.571, rag: 0.571 }),
    evidence_refs: Object.freeze(["src/personal-assistant/desktop-bridge/nl-resolver.mjs"]),
    notes: "Roadmap deferred. El control de escritorio permanece permission-gated."
  })
});

export class GapPrioritizerError extends Error {
  constructor(message, code = "GAP_PRIORITIZER_FAIL_CLOSED") {
    super(message);
    this.name = "GapPrioritizerError";
    this.code = code;
    this.failClosed = true;
  }
}

function failClosed(message, code) {
  throw new GapPrioritizerError(`${message} (fail-closed)`, code);
}

function asScore(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  if (numeric > 1 && numeric <= 100) return numeric / 100;
  if (numeric < 0 || numeric > 1) {
    failClosed(`puntuación fuera de rango: ${value}`, "INVALID_SCORE");
  }
  return numeric;
}

function bestScore(scores) {
  const values = [scores.deterministic_engine, scores.base_full_prompt, scores.rag]
    .map(asScore)
    .filter((value) => value !== null);
  if (values.length === 0) return null;
  return Math.max(...values);
}

function normalizeDomainMetricsInput(domainMetrics) {
  if (domainMetrics == null) {
    return SPECIALIST_DOMAIN_IDS.map((id) => ({ ...VERIFIED_DOMAIN_METRICS[id] }));
  }

  if (Array.isArray(domainMetrics)) {
    return domainMetrics.map((entry) => ({ ...entry }));
  }

  if (typeof domainMetrics !== "object") {
    failClosed("domainMetrics debe ser un objeto o un array", "INVALID_DOMAIN_METRICS");
  }

  if (domainMetrics.domains && typeof domainMetrics.domains === "object") {
    return normalizeDomainMetricsInput(domainMetrics.domains);
  }

  if (typeof domainMetrics.domain === "string") {
    return [{ ...domainMetrics }];
  }

  return SPECIALIST_DOMAIN_IDS.filter((id) => domainMetrics[id]).map((id) => ({
    domain: id,
    ...domainMetrics[id]
  }));
}

function scoreDomain(raw) {
  const domainId = String(raw?.domain ?? "").trim();
  const catalog = getSpecialistDomain(domainId);
  const scores = {
    deterministic_engine: asScore(raw?.scores?.deterministic_engine ?? raw?.deterministic_engine),
    base_full_prompt: asScore(raw?.scores?.base_full_prompt ?? raw?.base_full_prompt),
    rag: asScore(raw?.scores?.rag ?? raw?.rag)
  };
  const verified = raw?.verified === true;
  const numericCalculation =
    raw?.numeric_calculation === true ||
    catalog.always_defer_numeric_to_deterministic === true ||
    isNumericSpecialistDomain(domainId);
  const best = bestScore(scores);
  const gap = best === null ? 1 : Number((1 - best).toFixed(4));

  let decision = TRAINING_DECISIONS.DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG;
  let reason = "evidencia insuficiente o hueco cerrable con prompt/RAG";

  if (catalog.status === DOMAIN_STATUS.ROADMAP_DEFERRED) {
    if (catalog.id === "tax" || catalog.id === "finance") {
      decision = TRAINING_DECISIONS.DO_NOT_TRAIN_USE_DETERMINISTIC;
      reason = "roadmap_deferred: tax/finance solo autorizan clasificación, extracción y explicación; el cálculo es determinista";
    } else {
      decision = TRAINING_DECISIONS.DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG;
      reason = "roadmap_deferred: dominio fuera de las dos especialidades activas; sin dataset pesado ni piloto";
    }
  } else if (!verified) {
    decision = TRAINING_DECISIONS.DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG;
    reason = "sin evidencia de benchmark verificada no se autoriza entrenamiento";
  } else if (catalog.id === "tax" || catalog.id === "finance") {
    decision = TRAINING_DECISIONS.DO_NOT_TRAIN_USE_DETERMINISTIC;
    reason = "los cálculos numéricos de tax/finance se diferirán siempre al motor determinista";
  } else if (
    catalog.id !== "multilingual_document_extraction" &&
    (scores.deterministic_engine ?? 0) >= DETERMINISTIC_SUFFICIENCY
  ) {
    decision = TRAINING_DECISIONS.DO_NOT_TRAIN_USE_DETERMINISTIC;
    reason = "el motor determinista ya cubre el dominio con evidencia verificada";
  } else if (
    catalog.id !== "multilingual_document_extraction" &&
    ((scores.base_full_prompt ?? 0) >= PROMPT_RAG_SUFFICIENCY || (scores.rag ?? 0) >= PROMPT_RAG_SUFFICIENCY)
  ) {
    decision = TRAINING_DECISIONS.DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG;
    reason = "base_full_prompt o RAG cierran el hueco; optimizar prompt/RAG antes de entrenar";
  } else if (gap >= MIN_VERIFIED_GAP) {
    decision = TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT;
    reason = "hueco verificado residual frente a deterministic_engine / base_full_prompt / RAG";
  }

  if (
    decision === TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT &&
    !ACTIVE_SPECIALIST_IDS.includes(domainId)
  ) {
    decision = TRAINING_DECISIONS.DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG;
    reason = "solo las especialidades activas pueden optar a piloto";
  }

  return {
    domain: domainId,
    catalog_status: catalog.status,
    verified,
    numeric_calculation: numericCalculation,
    scores,
    best_non_train_score: best,
    verified_gap: gap,
    decision,
    reason,
    founder_gate: LL20_FOUNDER_GATE,
    gpu_training_launched: false,
    evidence_refs: Object.freeze([...(raw?.evidence_refs ?? catalog.evidence_refs)]),
    notes: raw?.notes ?? catalog.notes
  };
}

function applyPilotCap(scored) {
  const justified = scored
    .filter((row) => row.decision === TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT)
    .sort((a, b) => b.verified_gap - a.verified_gap || a.domain.localeCompare(b.domain));

  const allowed = new Set(justified.slice(0, MAX_CONCURRENT_PILOTS).map((row) => row.domain));
  const deferred = [];

  const domains = scored.map((row) => {
    if (row.decision !== TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT) return row;
    if (allowed.has(row.domain)) {
      return {
        ...row,
        pilot_rank: justified.findIndex((item) => item.domain === row.domain) + 1,
        concurrent_pilot_slot: true
      };
    }
    deferred.push(row.domain);
    return {
      ...row,
      decision: TRAINING_DECISIONS.DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG,
      reason: `tope de ${MAX_CONCURRENT_PILOTS} pilotos concurrentes; ${row.domain} queda en cola`,
      deferred_by_pilot_cap: true,
      original_decision: TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT
    };
  });

  return { domains, justified_before_cap: justified.map((row) => row.domain), deferred_by_cap: deferred };
}

export function routeNumericCalculation(domainId, taskType = domainId) {
  const catalog = getSpecialistDomain(domainId);
  const fiscal = isFiscalNumericTask(taskType, catalog.always_defer_numeric_to_deterministic);
  if (catalog.always_defer_numeric_to_deterministic || fiscal || catalog.id === "tax" || catalog.id === "finance") {
    const selected = selectEngineForTask({
      taskType:
        catalog.id === "tax"
          ? "tax"
          : catalog.id === "finance"
            ? "financial_calculation"
            : catalog.id === "multilingual_document_extraction"
              ? "invoice_math"
              : taskType,
      requireDeterministic: true,
      language: "es"
    });
    return {
      domain: catalog.id,
      deferred: true,
      generative_allowed_roles: [...(catalog.generative_allowed_roles ?? [])],
      engine_id: selected.engine_id ?? selected.selected?.engine_id ?? DETERMINISTIC_ENGINE_ID,
      family: selected.family ?? selected.selected?.family ?? "deterministic_engine",
      daily_llm_id: DAILY_BASELINE_ENGINE_ID
    };
  }
  return {
    domain: catalog.id,
    deferred: false,
    generative_allowed_roles: [...(catalog.generative_allowed_roles ?? [])],
    engine_id: catalog.default_engine_id,
    family: catalog.preferred_engines[0],
    daily_llm_id: DAILY_BASELINE_ENGINE_ID
  };
}

export function assertPilotTrainingPolicy(report) {
  const pilots = (report?.domains ?? []).filter(
    (row) => row.decision === TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT
  );
  if (pilots.length > MAX_CONCURRENT_PILOTS) {
    failClosed(
      `entrenamiento simultáneo bloqueado: ${pilots.length} pilotos > ${MAX_CONCURRENT_PILOTS}`,
      "SIMULTANEOUS_TRAINING_BLOCKED"
    );
  }
  if (pilots.length === SPECIALIST_DOMAIN_IDS.length) {
    failClosed("queda prohibido entrenar los 8 dominios a la vez", "TRAIN_ALL_DOMAINS_BLOCKED");
  }
  for (const pilot of pilots) {
    if (!ACTIVE_SPECIALIST_IDS.includes(pilot.domain)) {
      failClosed(`piloto no activo bloqueado: ${pilot.domain}`, "INACTIVE_PILOT_BLOCKED");
    }
    if (ROADMAP_DEFERRED_DOMAIN_IDS.includes(pilot.domain)) {
      failClosed(`dominio roadmap_deferred no puede entrenarse: ${pilot.domain}`, "ROADMAP_TRAINING_BLOCKED");
    }
  }
  if (report?.gpu_training_launched === true) {
    failClosed("LL20 no lanza trabajos GPU", "GPU_TRAINING_FORBIDDEN");
  }
  return true;
}

/**
 * Puntúa la carencia real de cada dominio y emite una decisión priorizada.
 * Acepta métricas verificadas, un mapa por dominio o usa la evidencia del repo.
 */
export function evaluateTrainingJustification(domainMetrics) {
  assertCatalogCoverage();
  assertTaxFinanceGenerativeInvariant();
  const normalized = normalizeDomainMetricsInput(domainMetrics);
  if (normalized.length === 0) {
    failClosed("no hay métricas de dominio para evaluar", "EMPTY_DOMAIN_METRICS");
  }

  const seen = new Set();
  const scored = [];
  for (const entry of normalized) {
    const domainId = String(entry?.domain ?? "").trim();
    getSpecialistDomain(domainId);
    if (seen.has(domainId)) {
      failClosed(`métricas duplicadas para ${domainId}`, "DUPLICATE_DOMAIN_METRICS");
    }
    seen.add(domainId);
    scored.push(scoreDomain(entry));
  }

  for (const domainId of SPECIALIST_DOMAIN_IDS) {
    if (!seen.has(domainId) && domainMetrics == null) {
      scored.push(scoreDomain(VERIFIED_DOMAIN_METRICS[domainId]));
    }
  }

  const capped = applyPilotCap(scored);
  const pilots = capped.domains.filter(
    (row) => row.decision === TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT
  );

  const report = {
    schema: "ll20.gap.prioritizer.v1",
    synthetic_marker: LL20_SYNTHETIC_MARKER,
    founder_gate: LL20_FOUNDER_GATE,
    founder_independent_promotion: true,
    gpu_training_launched: false,
    max_concurrent_pilots: MAX_CONCURRENT_PILOTS,
    simultaneous_all_domains_blocked: true,
    train_all_eight: false,
    active_specialists: [...ACTIVE_SPECIALIST_IDS],
    roadmap_deferred: [...ROADMAP_DEFERRED_DOMAIN_IDS],
    justified_before_cap: capped.justified_before_cap,
    deferred_by_cap: capped.deferred_by_cap,
    authorized_pilots: pilots.map((row) => row.domain),
    domains: capped.domains,
    tax_finance_invariant: TAX_FINANCE_GENERATIVE_INVARIANT,
    numeric_routing: {
      tax: routeNumericCalculation("tax", "tax"),
      finance: routeNumericCalculation("finance", "financial_calculation"),
      multilingual_document_extraction: routeNumericCalculation(
        "multilingual_document_extraction",
        "invoice_math"
      )
    }
  };

  assertPilotTrainingPolicy(report);
  return report;
}
