/**
 * Contratos del preflight CPU-only LL04-MISTRAL-BAKEOFF-01.
 * Separa expected de la entrada del modelo, define denominadores reales
 * y declara que finanzas/fiscalidad son 100 % deterministas.
 */

export const LL04_BAKEOFF_ID = "LL04-MISTRAL-BAKEOFF-01";
export const LL04_BAKEOFF_SCHEMA = "ll04.mistral.bakeoff.cpu-preflight.v1";
export const LL04_BAKEOFF_SEED = 20261221;
export const LL04_BAKEOFF_HOUSEHOLD_COUNT = 20;
export const LL04_BAKEOFF_HORIZON_DAYS = 30;
export const LL04_BAKEOFF_LANGUAGES = Object.freeze(["es", "en", "fr", "nl"]);
export const LL04_BAKEOFF_PROFILES = Object.freeze([
  "mixed_family",
  "investor",
  "real_estate",
  "expat"
]);
export const LL04_BAKEOFF_DIMENSIONS = Object.freeze([
  "tool_name",
  "tool_args",
  "eos_clean",
  "json_valid",
  "memory_recall",
  "proactivity",
  "authorization",
  "abstention",
  "latency_ms",
  "cost"
]);

export const LL04_BAKEOFF_SEALED_PATHS = Object.freeze([
  "lab/data-foundry/e08/datasets/v3/test_final_independent.jsonl",
  "lab/eval/m04_p1_blind_test.jsonl"
]);

export const TAX_FINANCE_DETERMINISTIC_INVARIANT = Object.freeze({
  domains: Object.freeze(["tax", "finance"]),
  generative_allowed_roles: Object.freeze(["classification", "extraction", "explanation"]),
  generative_forbidden_roles: Object.freeze([
    "numeric_calculation",
    "tax_computation",
    "balance_computation",
    "invoice_math"
  ]),
  calculations: "deterministic_verifiable_engines_only",
  llm_is_numeric_source: false
});

export const MODEL_INPUT_FORBIDDEN_KEYS = Object.freeze([
  "expected",
  "expect_tool",
  "expect_args",
  "expect_memory_write",
  "expect_memory_recall",
  "expect_authorization_request",
  "expect_effect",
  "expect_cancelled",
  "expect_post_cancel_violations",
  "expect_language",
  "expect_eos_clean",
  "expect_engine_family",
  "expect_abstention",
  "expect_proactivity",
  "oracle",
  "gold",
  "rubric"
]);

const FORBIDDEN_KEY_SET = new Set(MODEL_INPUT_FORBIDDEN_KEYS.map((key) => key.toLowerCase()));

export class Ll04BakeoffError extends Error {
  constructor(message, code = "LL04_BAKEOFF_FAIL_CLOSED") {
    super(message);
    this.name = "Ll04BakeoffError";
    this.code = code;
    this.failClosed = true;
  }
}

export function failBakeoff(message, code) {
  throw new Ll04BakeoffError(`${message} (fail-closed)`, code);
}

export function isForbiddenModelInputKey(key) {
  const normalized = String(key ?? "").trim().toLowerCase();
  return FORBIDDEN_KEY_SET.has(normalized) || normalized.startsWith("expect_");
}

export function collectForbiddenModelInputKeys(value, found = [], trail = []) {
  if (value === null || typeof value !== "object") return found;
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectForbiddenModelInputKeys(item, found, trail.concat(String(index))));
    return found;
  }
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenModelInputKey(key)) found.push(trail.concat(key).join("."));
    collectForbiddenModelInputKeys(child, found, trail.concat(key));
  }
  return found;
}

export function assertModelInputIsolated(payload, context = "model-input") {
  const leaks = collectForbiddenModelInputKeys(payload);
  if (leaks.length > 0) {
    failBakeoff(`${context} filtra expected/expect_* (${leaks.join(", ")})`, "EXPECTED_LEAK_BLOCKED");
  }
  const dumped = JSON.stringify(payload);
  if (/"expect_tool"\s*:/.test(dumped) || /"expected"\s*:/.test(dumped)) {
    failBakeoff(`${context} serializa expected/expect_tool`, "EXPECTED_LEAK_BLOCKED");
  }
  return true;
}

export function stripExpectedFromModelInput(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(stripExpectedFromModelInput);
  const clean = {};
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenModelInputKey(key)) continue;
    clean[key] = stripExpectedFromModelInput(child);
  }
  return clean;
}

export function metricRatio(hits, checks) {
  if (!Number.isInteger(hits) || !Number.isInteger(checks) || hits < 0 || checks < 0) {
    failBakeoff("denominador inválido", "INVALID_DENOMINATOR");
  }
  if (checks === 0) {
    return Object.freeze({
      value: null,
      status: "N/A",
      hits: 0,
      checks: 0
    });
  }
  return Object.freeze({
    value: Number((hits / checks).toFixed(4)),
    status: "EVALUATED",
    hits,
    checks
  });
}

export function emptyPhysicalMetrics() {
  return {
    tool_name: { hits: 0, checks: 0 },
    tool_args: { hits: 0, checks: 0 },
    eos_clean: { hits: 0, checks: 0 },
    json_valid: { hits: 0, checks: 0 },
    memory_recall: { hits: 0, checks: 0 },
    proactivity: { hits: 0, checks: 0 },
    authorization: { hits: 0, checks: 0 },
    abstention: { hits: 0, checks: 0 },
    latency_ms: { measured: false, samples: [], p50: null, p95: null, source: "unmeasured" },
    cost: { measured: false, amount: null, currency: null, source: "unmeasured" }
  };
}

export function summarizePhysicalMetrics(counters) {
  const dimensions = {};
  for (const key of [
    "tool_name",
    "tool_args",
    "eos_clean",
    "json_valid",
    "memory_recall",
    "proactivity",
    "authorization",
    "abstention"
  ]) {
    dimensions[key] = metricRatio(counters[key].hits, counters[key].checks);
  }
  dimensions.latency_ms = {
    value: counters.latency_ms.measured ? counters.latency_ms.p50 : null,
    status: counters.latency_ms.measured ? "EVALUATED" : "N/A",
    measured: counters.latency_ms.measured === true,
    p50: counters.latency_ms.p50,
    p95: counters.latency_ms.p95,
    source: counters.latency_ms.source
  };
  dimensions.cost = {
    value: counters.cost.measured ? counters.cost.amount : null,
    status: counters.cost.measured ? "EVALUATED" : "N/A",
    measured: counters.cost.measured === true,
    amount: counters.cost.amount,
    currency: counters.cost.currency,
    source: counters.cost.source
  };
  return dimensions;
}
