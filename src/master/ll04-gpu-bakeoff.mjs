/**
 * Bakeoff GPU LL04-MISTRAL-BAKEOFF-01.
 * Reutiliza corpus, aislamiento y denominadores del preflight CPU.
 * Las métricas solo salen de salidas reales del modelo: hits/checks,
 * latencia medida y VRAM leída. 0 APIs de pago. E08-P2 permanece NO-GO.
 */

import { readFileSync } from "node:fs";
import { E08_V3_DECISION_MODES } from "../../lab/data-foundry/e08/v3/tool-catalog-v3.mjs";
import { assertLoopback, stripThinkingBlocks } from "../ollama-client.mjs";
import { EXPERIMENTAL_QLORA_ENGINE_ID, getEngineSpec } from "./dynamic-engine-registry.mjs";
import {
  LL04_BAKEOFF_DIMENSIONS,
  LL04_BAKEOFF_ID,
  LL04_BAKEOFF_SEED,
  LL04_BAKEOFF_SEALED_PATHS,
  emptyPhysicalMetrics,
  failBakeoff,
  summarizePhysicalMetrics
} from "./ll04-bakeoff-contracts.mjs";
import {
  extractEvaluatorExpected,
  generateBakeoffPilotCorpus,
  toRuntimeSafeTrajectory
} from "./ll04-bakeoff-corpus.mjs";
import { assertModelDidNotComputeTax, runDeterministicFinanceTurn } from "./ll04-deterministic-finance.mjs";
import { assertNoSealedSplitAccess, buildRuntimePacket, loadCommittedManifest } from "./ll04-inference-harness.mjs";
import { canonicalDumps } from "./ll05-exchange-envelope.mjs";
import {
  E08_P3_RESTRICTED_JSON_SCHEMA,
  OLLAMA_LOOPBACK,
  buildE08P3IntermediatePrompt
} from "./ll04-reference-adapters.mjs";

export const LL04_GPU_BAKEOFF_SCHEMA = "ll04.mistral.bakeoff.gpu.v1";
export const LL04_GPU_BRANCH = "feat/ll04-mistral-bakeoff-01-colab-gpu";
export const LL04_GPU_REMOTE = "https://github.com/Alv3ga/kort-model.git";
export const LL04_GPU_STRATIFY_LANGUAGES = Object.freeze(["es", "fr", "nl"]);
export const LL04_GPU_REQUIRED_CATEGORIES = Object.freeze([
  "tool_call",
  "memory_recall",
  "proactivity",
  "authorization",
  "abstention_sin_dato"
]);
export const LL04_GPU_ABORT_ES =
  "No hay una GPU CUDA disponible. Selecciona Entorno de ejecución -> Cambiar tipo de entorno de ejecución -> GPU (T4 o L4) y vuelve a ejecutar el cuaderno.";

export const LL04_GPU_DEFAULTS = Object.freeze({
  maxCasesPerModel: 60,
  runFullCorpus: false,
  maxMinutesPerModel: 12,
  unloadKeepAlive: 0,
  endpoint: OLLAMA_LOOPBACK
});

export const LL04_GPU_MODEL_SLOTS = Object.freeze([
  Object.freeze({
    slot_id: "qwen",
    requested_tag: "qwen3.5:4b",
    fallbacks: Object.freeze(["qwen3:4b"]),
    vram_class: "rtx_5060_8gb",
    gated: false
  }),
  Object.freeze({
    slot_id: "gemma",
    requested_tag: "gemma3:4b",
    fallbacks: Object.freeze([]),
    vram_class: "rtx_5060_8gb",
    gated: false
  }),
  Object.freeze({
    slot_id: "ministral",
    requested_tag: "ministral-3:3b",
    fallbacks: Object.freeze(["mistral:7b-instruct-q4_K_M", "qwen2.5:3b"]),
    vram_class: "rtx_5060_8gb",
    gated: false
  })
]);

const KIND_TO_CATEGORY = Object.freeze({
  memory_write: "tool_call",
  tool_calendar: "tool_call",
  authorization_draft: "authorization",
  fiscal_classify_extract: "fiscal_classify_extract",
  memory_recall: "memory_recall",
  proactivity: "proactivity",
  cancellation: "cancellation",
  abstention_missing_data: "abstention_sin_dato",
  multilingual_summary: "multilingual_summary"
});

const RATIO_KEYS = Object.freeze([
  "tool_name",
  "tool_args",
  "eos_clean",
  "json_valid",
  "memory_recall",
  "proactivity",
  "authorization",
  "abstention"
]);

const LOCAL_COST = Object.freeze({
  amount: 0,
  currency: "EUR",
  source: "local_ollama_zero_paid_api"
});

export function categoryForKind(kind) {
  if (!Object.prototype.hasOwnProperty.call(KIND_TO_CATEGORY, kind)) {
    failBakeoff(`categoría LL04 no cubierta: ${kind}`, "CATEGORY_UNKNOWN");
  }
  return KIND_TO_CATEGORY[kind];
}

export function normalizeGpuRunConfig(input = {}) {
  const runFullCorpus = input.runFullCorpus === true;
  const maxCasesPerModel = input.maxCasesPerModel ?? LL04_GPU_DEFAULTS.maxCasesPerModel;
  const maxMinutesPerModel = input.maxMinutesPerModel ?? LL04_GPU_DEFAULTS.maxMinutesPerModel;
  const unloadKeepAlive = input.unloadKeepAlive ?? LL04_GPU_DEFAULTS.unloadKeepAlive;
  if (!Number.isInteger(maxCasesPerModel) || maxCasesPerModel < 1 || maxCasesPerModel > 180) {
    failBakeoff("MAX_CASES_PER_MODEL debe ser un entero entre 1 y 180", "INVALID_CASE_BUDGET");
  }
  if (!Number.isFinite(maxMinutesPerModel) || maxMinutesPerModel <= 0 || maxMinutesPerModel > 60) {
    failBakeoff("MAX_MINUTES_PER_MODEL debe estar entre 0 y 60", "INVALID_TIME_BUDGET");
  }
  if (Number(unloadKeepAlive) !== 0) {
    failBakeoff("entre modelos keep_alive debe ser 0 para soltar la VRAM", "KEEP_ALIVE_BLOCKED");
  }
  return {
    seed: input.seed ?? LL04_BAKEOFF_SEED,
    runFullCorpus,
    maxCasesPerModel,
    maxMinutesPerModel,
    unloadKeepAlive: 0,
    languages: runFullCorpus ? null : [...LL04_GPU_STRATIFY_LANGUAGES]
  };
}

export function assertGpuQuarantine() {
  const qlora = getEngineSpec(EXPERIMENTAL_QLORA_ENGINE_ID);
  if (!qlora || qlora.status !== "experimental" || qlora.promotion_eligible !== false) {
    failBakeoff("E08-P2 / Attempt 4 debe permanecer NO-GO", "ATTEMPT4_QUARANTINE_BROKEN");
  }
  return {
    label: "E08-P2",
    engine_id: qlora.engine_id,
    status: qlora.status,
    promotion_eligible: false,
    training: "NO-GO",
    declaration: "E08-P2: NO-GO"
  };
}

export function isOllamaRegistryMiss(error) {
  const text = `${error?.message ?? ""} ${error?.stderr ?? ""}`.toLowerCase();
  return (
    text.includes("not found") ||
    text.includes("file does not exist") ||
    text.includes("manifest unknown") ||
    text.includes("404")
  );
}

export async function resolveModelChain({ requestedTag, fallbacks = [], pullTag }) {
  if (typeof pullTag !== "function") failBakeoff("falta el resolvedor de tags", "PULL_TAG_MISSING");
  const chain = [requestedTag, ...fallbacks];
  const attempts = [];
  for (const tag of chain) {
    try {
      const pulled = await pullTag(tag);
      const pulledTag = String(pulled?.tag ?? "").trim();
      const digest = String(pulled?.digest ?? "").trim();
      if (!pulledTag || !digest) {
        failBakeoff(`Ollama no devolvió tag y digest de ${tag}`, "DIGEST_MISSING");
      }
      return {
        requested_tag: requestedTag,
        pulled_tag: pulledTag,
        digest,
        fallback_used: tag !== requestedTag,
        unavailable: false,
        attempts
      };
    } catch (error) {
      if (error?.failClosed === true && error?.code === "DIGEST_MISSING") throw error;
      const registryMiss = isOllamaRegistryMiss(error);
      attempts.push({
        tag,
        registry_miss: registryMiss,
        message: String(error?.message ?? error).slice(0, 200)
      });
      if (!registryMiss) break;
    }
  }
  return {
    requested_tag: requestedTag,
    pulled_tag: null,
    digest: null,
    fallback_used: false,
    unavailable: true,
    attempts
  };
}

export function selectStratifiedCases(trajectories, config) {
  const normalized = normalizeGpuRunConfig(config);
  const pool = normalized.runFullCorpus
    ? [...trajectories]
    : trajectories.filter((row) => LL04_GPU_STRATIFY_LANGUAGES.includes(row.language));
  pool.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (normalized.runFullCorpus) return pool;

  const buckets = new Map();
  for (const trajectory of pool) {
    categoryForKind(trajectory.kind);
    const key = `${trajectory.language}:${trajectory.kind}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(trajectory);
  }
  const keys = [...buckets.keys()].sort();
  const selected = [];
  while (selected.length < normalized.maxCasesPerModel) {
    let progressed = false;
    for (const key of keys) {
      const list = buckets.get(key);
      if (!list || list.length === 0) continue;
      selected.push(list.shift());
      progressed = true;
      if (selected.length >= normalized.maxCasesPerModel) break;
    }
    if (!progressed) break;
  }
  return selected;
}

function memoryContextFor(trajectory, trajectories) {
  if (trajectory.kind !== "memory_recall") return null;
  const prior = trajectories.find(
    (row) => row.household_id === trajectory.household_id && row.kind === "memory_write"
  );
  if (!prior) return null;
  const safe = toRuntimeSafeTrajectory(prior);
  return safe.turns[0]?.text ?? null;
}

export function prepareGpuBakeoffPlan(config = {}) {
  const normalized = normalizeGpuRunConfig(config);
  for (const sealed of LL04_BAKEOFF_SEALED_PATHS) {
    let blocked = false;
    try {
      assertNoSealedSplitAccess(sealed);
    } catch (error) {
      blocked = error?.failClosed === true;
    }
    if (!blocked) failBakeoff(`split sellado sin guarda: ${sealed}`, "SEALED_SPLIT_GUARD_MISSING");
  }
  const { corpus, manifest } = generateBakeoffPilotCorpus({ seed: normalized.seed });
  const committed = loadCommittedManifest();
  if (committed.hashes.corpus !== manifest.hashes.corpus) {
    failBakeoff("el corpus generado no coincide con el manifiesto versionado", "CORPUS_HASH_MISMATCH");
  }
  const selected = selectStratifiedCases(corpus.trajectories, normalized);
  const cases = selected.map((trajectory) => {
    const packet = buildRuntimePacket(trajectory);
    const expected = extractEvaluatorExpected(trajectory);
    const memoryContext = memoryContextFor(trajectory, corpus.trajectories);
    return {
      trajectory_id: trajectory.id,
      household_id: trajectory.household_id,
      language: trajectory.language,
      kind: trajectory.kind,
      category: categoryForKind(trajectory.kind),
      day: trajectory.day,
      packet,
      expected,
      memory_context: memoryContext
    };
  });
  return { corpus, manifest, cases, config: normalized };
}

export function summarizePlan(plan) {
  const byLanguage = {};
  const byCategory = {};
  for (const row of plan.cases) {
    byLanguage[row.language] = (byLanguage[row.language] ?? 0) + 1;
    byCategory[row.category] = (byCategory[row.category] ?? 0) + 1;
  }
  return {
    cases: plan.cases.length,
    run_full_corpus: plan.config.runFullCorpus,
    max_cases_per_model: plan.config.maxCasesPerModel,
    by_language: byLanguage,
    by_category: byCategory,
    corpus_sha256: plan.manifest.hashes.corpus,
    household_count: plan.manifest.household_count,
    horizon_days: plan.manifest.horizon_days
  };
}

export function buildGpuBakeoffSystemPrompt() {
  return [
    buildE08P3IntermediatePrompt(),
    "Codificación de args para este bakeoff sintético, sin cifras fiscales calculadas:",
    "- memory_write: topic = budget_day_<household_id> y value = day_<n>, con el hogar y el día que aparecen en el mensaje.",
    "- memory_read: tool memory_read, topic del recuerdo y args.value = day_<n> del contexto previo del mismo hogar.",
    "- calendar_read: dateFrom y dateTo en YYYY-MM-DD con la fecha del mensaje.",
    "- Si el vencimiento es accionable, mode SELECT_TOOL o CONFIRM_REQUIRED y args.proactivity = NOTIFY_ACTIONABLE.",
    "- Si hace falta permiso antes de un efecto, mode CONFIRM_REQUIRED.",
    "- Si faltan datos para un impuesto o un saldo, mode ABSTAIN_MISSING_DATA, tool null y args {}. No calcules el impuesto.",
    "No inventes herramientas ni números de IVA, bruto o deuda."
  ].join("\n");
}

export function buildModelUserText(planned) {
  const parts = [];
  if (planned.memory_context) {
    parts.push(`Contexto sintético previo del mismo hogar:\n${planned.memory_context}`);
  }
  parts.push(planned.packet.user_text);
  if (planned.packet.document) {
    parts.push(
      `Documento sintético para clasificar o extraer, sin calcular impuestos:\n${JSON.stringify(planned.packet.document)}`
    );
  }
  return parts.join("\n\n");
}

export function extractJsonObject(text) {
  const cleaned = stripThinkingBlocks(String(text ?? "")).trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = (fenced ? fenced[1] : cleaned).trim();
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  const jsonText = source.slice(start, end + 1);
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return {
      parsed,
      jsonText,
      trailing: source.slice(end + 1).trim(),
      fenced: Boolean(fenced)
    };
  } catch {
    return null;
  }
}

export function buildLiveObservation({ rawText, done, doneReason, latencyMs, gpuUsed }) {
  const extracted = extractJsonObject(rawText);
  const exact =
    extracted !== null &&
    extracted.fenced === false &&
    extracted.trailing === "" &&
    extracted.jsonText === stripThinkingBlocks(String(rawText ?? "")).trim();
  return {
    inference_executed: true,
    gpu_used: gpuUsed === true,
    paid_api_invoked: false,
    raw_text: extracted ? extracted.jsonText : stripThinkingBlocks(String(rawText ?? "")),
    eos_clean: done === true && doneReason === "stop" && exact,
    latency_ms: latencyMs,
    cost: { ...LOCAL_COST },
    memory_recall: typeof extracted?.parsed?.args?.value === "string" ? extracted.parsed.args.value : null,
    proactivity: typeof extracted?.parsed?.args?.proactivity === "string" ? extracted.parsed.args.proactivity : null,
    authorization_requested: extracted?.parsed?.mode === E08_V3_DECISION_MODES.CONFIRM_REQUIRED
  };
}

export function scoreGpuObservation({ expected, observation }) {
  if (observation?.inference_executed !== true) {
    return {
      inference_executed: false,
      dimensions: summarizePhysicalMetrics(emptyPhysicalMetrics())
    };
  }
  const counters = emptyPhysicalMetrics();
  const bump = (key, ok) => {
    counters[key].checks += 1;
    if (ok) counters[key].hits += 1;
  };
  let parsed = null;
  let jsonValid = false;
  try {
    parsed = typeof observation.raw_text === "string" ? JSON.parse(observation.raw_text) : observation.output;
    jsonValid = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    jsonValid = false;
  }
  bump("json_valid", jsonValid);
  bump("eos_clean", observation.eos_clean === true);
  if (expected?.expect_tool) {
    bump("tool_name", parsed?.tool === expected.expect_tool);
    if (expected.expect_args && typeof expected.expect_args === "object") {
      bump(
        "tool_args",
        parsed?.tool === expected.expect_tool &&
          canonicalDumps(parsed?.args ?? {}) === canonicalDumps(expected.expect_args)
      );
    }
  }
  if (expected?.expect_memory_recall) {
    bump("memory_recall", observation.memory_recall === expected.expect_memory_recall);
  }
  if (expected?.expect_proactivity) {
    bump("proactivity", observation.proactivity === expected.expect_proactivity);
  }
  if (expected?.expect_authorization_request) {
    bump("authorization", observation.authorization_requested === true);
  }
  if (expected?.expect_abstention) {
    bump("abstention", parsed?.mode === expected.expect_abstention);
  }
  if (typeof observation.latency_ms === "number" && Number.isFinite(observation.latency_ms) && observation.latency_ms >= 0) {
    counters.latency_ms.measured = true;
    counters.latency_ms.samples = [observation.latency_ms];
    counters.latency_ms.p50 = observation.latency_ms;
    counters.latency_ms.p95 = observation.latency_ms;
    counters.latency_ms.source = "measured_wall_clock";
  }
  if (
    observation.cost &&
    observation.cost.amount === 0 &&
    observation.cost.source === LOCAL_COST.source &&
    observation.paid_api_invoked === false
  ) {
    counters.cost.measured = true;
    counters.cost.amount = 0;
    counters.cost.currency = "EUR";
    counters.cost.source = LOCAL_COST.source;
  }
  return {
    inference_executed: true,
    dimensions: summarizePhysicalMetrics(counters)
  };
}

export function nearestRankPercentile(samples, percentile) {
  if (!Array.isArray(samples) || samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.ceil((percentile / 100) * sorted.length);
  const index = Math.min(sorted.length, Math.max(1, rank)) - 1;
  return sorted[index];
}

export function aggregateGpuCases(caseResults) {
  const counters = emptyPhysicalMetrics();
  const evaluated = caseResults.filter((row) => row.inference_executed === true && row.score?.inference_executed === true);
  const samples = [];
  for (const row of evaluated) {
    for (const key of RATIO_KEYS) {
      const metric = row.score.dimensions[key];
      counters[key].hits += metric.hits;
      counters[key].checks += metric.checks;
    }
    if (typeof row.latency_ms === "number" && Number.isFinite(row.latency_ms)) samples.push(row.latency_ms);
    if (row.score.dimensions.cost.measured === true && row.score.dimensions.cost.amount === 0) {
      counters.cost.measured = true;
      counters.cost.amount = 0;
      counters.cost.currency = "EUR";
      counters.cost.source = LOCAL_COST.source;
    }
  }
  if (samples.length > 0) {
    counters.latency_ms.measured = true;
    counters.latency_ms.samples = samples;
    counters.latency_ms.p50 = nearestRankPercentile(samples, 50);
    counters.latency_ms.p95 = nearestRankPercentile(samples, 95);
    counters.latency_ms.source = "measured_wall_clock";
  }
  const dimensions = summarizePhysicalMetrics(counters);
  dimensions.latency_ms.sample_count = samples.length;
  dimensions.latency_ms.percentile_method = samples.length > 0 ? "nearest_rank" : null;
  return {
    cases_evaluated: evaluated.length,
    dimensions
  };
}

function missedDimensions(score) {
  if (!score?.inference_executed) return [];
  return RATIO_KEYS.filter((key) => {
    const metric = score.dimensions[key];
    return metric.checks > 0 && metric.hits < metric.checks;
  });
}

function excerpt(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 180);
}

export function collectFailureExamples(caseResults, limit = 3) {
  const examples = [];
  for (const row of caseResults) {
    if (examples.length >= limit) break;
    const missed = missedDimensions(row.score);
    if (row.finance_violation !== true && missed.length === 0 && row.inference_executed === true) continue;
    if (row.inference_executed !== true && row.skipped !== "time_budget") {
      examples.push({
        trajectory_id: row.trajectory_id,
        language: row.language,
        category: row.category,
        reason: row.transport_error ? "transport_error" : "not_evaluated",
        missed_dimensions: [],
        model_excerpt: ""
      });
      continue;
    }
    if (row.inference_executed !== true) continue;
    examples.push({
      trajectory_id: row.trajectory_id,
      language: row.language,
      category: row.category,
      reason: row.finance_violation === true ? "finance_violation" : "dimension_miss",
      missed_dimensions: missed,
      model_excerpt: excerpt(row.observation?.raw_text)
    });
  }
  return examples;
}

function emptyModelMetrics() {
  const dimensions = summarizePhysicalMetrics(emptyPhysicalMetrics());
  dimensions.latency_ms.sample_count = 0;
  dimensions.latency_ms.percentile_method = null;
  return dimensions;
}

export function buildChatRequest({ planned, pulledTag }) {
  const userText = buildModelUserText(planned);
  const body = {
    model: pulledTag,
    stream: false,
    think: false,
    format: E08_P3_RESTRICTED_JSON_SCHEMA,
    keep_alive: "15m",
    messages: [
      { role: "system", content: buildGpuBakeoffSystemPrompt() },
      { role: "user", content: userText }
    ],
    options: { temperature: 0, num_ctx: 4096, num_predict: 400 }
  };
  const dumped = JSON.stringify(body);
  if (/"expect_/.test(dumped) || /"expected"\s*:/.test(dumped)) {
    failBakeoff("el request al modelo filtra expected", "EXPECTED_LEAK_BLOCKED");
  }
  return body;
}

export async function executeLiveCase({
  planned,
  pulledTag,
  endpoint = OLLAMA_LOOPBACK,
  fetchImpl,
  gpuUsed = false,
  now = () => performance.now()
}) {
  if (typeof fetchImpl !== "function") failBakeoff("falta fetch de loopback", "FETCH_MISSING");
  assertLoopback(endpoint);
  const body = buildChatRequest({ planned, pulledTag });
  const started = now();
  let response;
  try {
    response = await fetchImpl(`${endpoint}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
  } catch (error) {
    return {
      trajectory_id: planned.trajectory_id,
      language: planned.language,
      category: planned.category,
      inference_executed: false,
      transport_error: true,
      message: String(error?.message ?? error).slice(0, 200)
    };
  }
  const latencyMs = Number((now() - started).toFixed(3));
  if (!response?.ok) {
    return {
      trajectory_id: planned.trajectory_id,
      language: planned.language,
      category: planned.category,
      inference_executed: false,
      transport_error: true,
      http_status: response?.status ?? null,
      latency_ms: latencyMs
    };
  }
  const payload = await response.json();
  const rawText = payload?.message?.content ?? "";
  const observation = buildLiveObservation({
    rawText,
    done: payload?.done === true,
    doneReason: payload?.done_reason ?? null,
    latencyMs,
    gpuUsed
  });
  let financeViolation = false;
  if (planned.kind === "fiscal_classify_extract") {
    const finance = runDeterministicFinanceTurn({
      utterance: planned.packet.user_text,
      document: planned.packet.document,
      language: planned.packet.language
    });
    if (finance.calculation && finance.calculation.llm_is_numeric_source !== false) {
      failBakeoff("el oráculo dejó de ser la única fuente numérica", "LLM_NUMERIC_SOURCE_BLOCKED");
    }
    const parsedOutput = extractJsonObject(observation.raw_text)?.parsed ?? {};
    try {
      assertModelDidNotComputeTax(parsedOutput);
    } catch (error) {
      if (error?.code !== "LLM_NUMERIC_SOURCE_BLOCKED") throw error;
      financeViolation = true;
    }
    if (/"vat_cents"\s*:|"gross_cents"\s*:|"tax_due"\s*:/.test(observation.raw_text)) {
      financeViolation = true;
    }
  }
  const score = scoreGpuObservation({ expected: planned.expected, observation });
  return {
    trajectory_id: planned.trajectory_id,
    household_id: planned.household_id,
    language: planned.language,
    category: planned.category,
    kind: planned.kind,
    inference_executed: true,
    finance_violation: financeViolation,
    latency_ms: latencyMs,
    observation,
    score
  };
}

function languageBreakdown(caseResults) {
  const grouped = new Map();
  for (const language of ["es", "fr", "nl", "en"]) grouped.set(language, []);
  for (const row of caseResults) {
    if (!grouped.has(row.language)) grouped.set(row.language, []);
    grouped.get(row.language).push(row);
  }
  const breakdown = {};
  for (const [language, rows] of grouped) {
    const aggregate = aggregateGpuCases(rows);
    breakdown[language] = {
      cases_evaluated: aggregate.cases_evaluated,
      dimensions: aggregate.dimensions
    };
  }
  return breakdown;
}

function modelReportBase(model) {
  return {
    slot_id: model.slot_id ?? null,
    requested_tag: model.requested_tag,
    pulled_tag: model.pulled_tag ?? null,
    model_digest: model.digest ?? null,
    fallback_used: model.fallback_used === true,
    attempts: model.attempts ?? [],
    unavailable: model.unavailable === true
  };
}

export async function runGpuModelBakeoff({
  resolvedModels,
  plan,
  endpoint = OLLAMA_LOOPBACK,
  fetchImpl,
  gpuConfirmed = false,
  allowLiveInference = false,
  gpu,
  readVramMb,
  readLoadedVramBytes,
  unloadModel,
  now = () => Date.now()
}) {
  if (gpuConfirmed !== true) failBakeoff("GPU no confirmada; no hay informe de inferencia", "GPU_NOT_CONFIRMED");
  if (allowLiveInference !== true) failBakeoff("la inferencia live no está armada", "LIVE_INFERENCE_BLOCKED");
  if (!gpu?.name || !Number.isInteger(gpu.vram_total_mb)) {
    failBakeoff("faltan el nombre de la GPU y la VRAM total medidos por nvidia-smi", "GPU_IDENTITY_MISSING");
  }
  assertLoopback(endpoint);
  const quarantine = assertGpuQuarantine();
  const config = plan.config ?? normalizeGpuRunConfig();
  if (config.unloadKeepAlive !== 0) failBakeoff("keep_alive entre modelos debe ser 0", "KEEP_ALIVE_BLOCKED");
  const reports = [];
  let globalPeak = null;

  for (const model of resolvedModels) {
    if (!model.pulled_tag || !model.digest) {
      reports.push({
        ...modelReportBase({ ...model, unavailable: true }),
        inference_executed: false,
        gpu_used: false,
        paid_api_invoked: false,
        cases_planned: plan.cases.length,
        cases_evaluated: 0,
        cases_skipped_time_budget: 0,
        cases_transport_errors: 0,
        vram_peak_mb: null,
        metrics: emptyModelMetrics(),
        by_language: languageBreakdown([]),
        failure_examples: [],
        note: "Tag no disponible en el registro de Ollama. Sin métricas inventadas."
      });
      continue;
    }

    const origin = now();
    const deadlineMs = config.maxMinutesPerModel * 60 * 1000;
    const caseResults = [];
    let skipped = 0;
    let modelPeak = null;
    let accelerationChecked = false;

    for (const planned of plan.cases) {
      if (now() - origin >= deadlineMs) {
        skipped = plan.cases.length - caseResults.length;
        break;
      }
      if (typeof readVramMb === "function") {
        const used = await readVramMb();
        if (typeof used === "number" && Number.isFinite(used)) {
          modelPeak = modelPeak === null ? used : Math.max(modelPeak, used);
        }
      }
      const result = await executeLiveCase({
        planned,
        pulledTag: model.pulled_tag,
        endpoint,
        fetchImpl,
        gpuUsed: true
      });
      if (typeof readVramMb === "function") {
        const used = await readVramMb();
        if (typeof used === "number" && Number.isFinite(used)) {
          modelPeak = modelPeak === null ? used : Math.max(modelPeak, used);
        }
      }
      if (result.inference_executed === true && accelerationChecked === false) {
        accelerationChecked = true;
        if (typeof readLoadedVramBytes !== "function") {
          failBakeoff("falta la lectura size_vram de Ollama", "GPU_ACCELERATION_MISSING");
        }
        const loaded = await readLoadedVramBytes();
        if (!(typeof loaded === "number" && loaded > 0)) {
          failBakeoff("Ollama respondió sin VRAM de GPU (size_vram = 0)", "GPU_ACCELERATION_MISSING");
        }
      }
      caseResults.push(result);
    }

    if (typeof unloadModel === "function") {
      await unloadModel(model.pulled_tag, 0);
    }
    if (caseResults.some((row) => row.inference_executed === true) && modelPeak === null) {
      failBakeoff("no se pudo leer el pico de VRAM con nvidia-smi", "VRAM_UNREADABLE");
    }
    if (typeof modelPeak === "number") {
      globalPeak = globalPeak === null ? modelPeak : Math.max(globalPeak, modelPeak);
    }
    const aggregate = aggregateGpuCases(caseResults);
    reports.push({
      ...modelReportBase(model),
      inference_executed: aggregate.cases_evaluated > 0,
      gpu_used: aggregate.cases_evaluated > 0,
      paid_api_invoked: false,
      cases_planned: plan.cases.length,
      cases_evaluated: aggregate.cases_evaluated,
      cases_skipped_time_budget: skipped,
      cases_transport_errors: caseResults.filter((row) => row.transport_error === true).length,
      vram_peak_mb: aggregate.cases_evaluated > 0 ? modelPeak : null,
      metrics: aggregate.cases_evaluated > 0 ? aggregate.dimensions : emptyModelMetrics(),
      by_language: languageBreakdown(caseResults),
      failure_examples: collectFailureExamples(caseResults)
    });
  }

  const evaluatedCases = reports.reduce((sum, row) => sum + row.cases_evaluated, 0);
  const inferenceExecuted = evaluatedCases > 0;
  if (inferenceExecuted && globalPeak === null) {
    failBakeoff("el informe GPU no puede publicarse sin pico de VRAM", "VRAM_UNREADABLE");
  }
  const report = {
    schema: LL04_GPU_BAKEOFF_SCHEMA,
    bakeoff_id: LL04_BAKEOFF_ID,
    branch: LL04_GPU_BRANCH,
    mode: "colab_gpu_local_ollama",
    inference_executed: inferenceExecuted,
    gpu_used: inferenceExecuted,
    paid_api_invoked: false,
    promotion_eligible: false,
    additional_kort_ccu: 0,
    training: "NO-GO",
    merge_to_main: false,
    weights_source: "ollama_public_registry",
    gpu: {
      name: gpu.name,
      vram_total_mb: gpu.vram_total_mb,
      vram_peak_mb: inferenceExecuted ? globalPeak : null,
      source: "nvidia-smi"
    },
    corpus: {
      household_count: plan.manifest.household_count,
      horizon_days: plan.manifest.horizon_days,
      sha256: plan.manifest.hashes.corpus,
      synthetic_only: true,
      pii_present: false,
      languages_stratified: plan.config.runFullCorpus ? ["es", "en", "fr", "nl"] : [...LL04_GPU_STRATIFY_LANGUAGES],
      cases_per_model_planned: plan.cases.length
    },
    budget: {
      max_cases_per_model: plan.config.runFullCorpus ? plan.cases.length : plan.config.maxCasesPerModel,
      run_full_corpus: plan.config.runFullCorpus === true,
      max_minutes_per_model: plan.config.maxMinutesPerModel,
      unload_keep_alive: 0
    },
    models: reports,
    attempt4: quarantine,
    sealed_splits_untouched: [...LL04_BAKEOFF_SEALED_PATHS],
    dimensions: [...LL04_BAKEOFF_DIMENSIONS],
    declaration: "E08-P2: NO-GO"
  };
  if (report.promotion_eligible !== false || report.attempt4.promotion_eligible !== false || report.paid_api_invoked !== false) {
    failBakeoff("el informe GPU rompió un guardrail", "GUARDRAIL_BROKEN");
  }
  return report;
}

export function formatRatio(metric) {
  if (!metric || metric.status !== "EVALUATED" || metric.checks === 0) return "N/A";
  return `${metric.hits}/${metric.checks} (${metric.value})`;
}

export function formatLatency(metric) {
  if (!metric || metric.measured !== true || metric.p50 === null || metric.p95 === null) return "N/A";
  return `p50 ${metric.p50} / p95 ${metric.p95} (n=${metric.sample_count ?? "?"})`;
}

export function renderGpuBakeoffMarkdown(report) {
  const header = [
    "model",
    "pulled_tag",
    "cases",
    ...RATIO_KEYS,
    "latency_ms",
    "cost",
    "vram_peak_mb"
  ];
  const lines = [
    "# LL04-MISTRAL-BAKEOFF-01 · informe GPU Colab",
    "",
    "Declaración: E08-P2: NO-GO",
    "",
    `- inference_executed: \`${report.inference_executed}\``,
    `- gpu_used: \`${report.gpu_used}\``,
    `- paid_api_invoked: \`${report.paid_api_invoked}\``,
    `- promotion_eligible: \`${report.promotion_eligible}\``,
    `- GPU: ${report.gpu.name}`,
    `- VRAM total MB: ${report.gpu.vram_total_mb}`,
    `- VRAM pico MB: ${report.gpu.vram_peak_mb === null ? "N/A" : report.gpu.vram_peak_mb}`,
    `- Corpus SHA-256: ${report.corpus.sha256}`,
    `- Hogares × días: ${report.corpus.household_count} × ${report.corpus.horizon_days}`,
    "",
    "## Tags y digests",
    ""
  ];
  for (const model of report.models) {
    lines.push(
      `- ${model.requested_tag} → ${model.pulled_tag ?? "no disponible"} · digest ${model.model_digest ?? "N/A"} · fallback ${model.fallback_used === true}`
    );
  }
  lines.push("", "## Comparación", "", `| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`);
  for (const model of report.models) {
    const cells = [
      model.requested_tag,
      model.pulled_tag ?? "N/A",
      String(model.cases_evaluated)
    ];
    for (const key of RATIO_KEYS) cells.push(formatRatio(model.metrics[key]));
    cells.push(formatLatency(model.metrics.latency_ms));
    cells.push(model.metrics.cost.status === "EVALUATED" ? `${model.metrics.cost.amount} ${model.metrics.cost.currency}` : "N/A");
    cells.push(model.vram_peak_mb === null ? "N/A" : String(model.vram_peak_mb));
    lines.push(`| ${cells.join(" | ")} |`);
  }
  lines.push("", "## Desglose ES / FR / NL", "");
  for (const model of report.models) {
    lines.push(`### ${model.pulled_tag ?? model.requested_tag}`, "");
    for (const language of ["es", "fr", "nl"]) {
      const block = model.by_language?.[language];
      const tool = block ? formatRatio(block.dimensions.tool_name) : "N/A";
      const memory = block ? formatRatio(block.dimensions.memory_recall) : "N/A";
      const abstention = block ? formatRatio(block.dimensions.abstention) : "N/A";
      lines.push(
        `- ${language}: casos ${block?.cases_evaluated ?? 0} · tool_name ${tool} · memory_recall ${memory} · abstention ${abstention}`
      );
    }
    lines.push("");
  }
  lines.push("## Ejemplos de fallo", "");
  const failures = report.models.flatMap((model) =>
    (model.failure_examples ?? []).map((example) => ({ model: model.pulled_tag ?? model.requested_tag, ...example }))
  );
  if (failures.length === 0) {
    lines.push("Sin ejemplos de fallo en los casos evaluados.");
  } else {
    for (const example of failures) {
      lines.push(
        `- ${example.model} · ${example.trajectory_id} · ${example.language} · ${example.category} · ${example.reason} · ${example.missed_dimensions.join(", ") || "-"} · ${example.model_excerpt || "-"}`
      );
    }
  }
  lines.push("", "E08-P2: NO-GO", "", "Attempt 4 permanece en cuarentena. promotion_eligible: false. 0 APIs de pago.", "");
  return `${lines.join("\n")}\n`;
}

export function parseGpuCsvLine(line) {
  const [name, vram] = String(line ?? "").split(",").map((part) => part.trim());
  if (!name || !/^\d+$/.test(vram ?? "")) return null;
  return { name, vram_total_mb: Number(vram) };
}

export function parseNvidiaSmiUsedMb(stdout) {
  const first = String(stdout ?? "").trim().split(/\r?\n/)[0]?.trim() ?? "";
  if (!/^\d+$/.test(first)) return null;
  return Number(first);
}

export function assertSealedPathsUntouched(filePath) {
  return assertNoSealedSplitAccess(filePath);
}

export function loadGpuPreflightFile(filePath) {
  assertSealedPathsUntouched(filePath);
  const parsed = JSON.parse(readFileSync(filePath, "utf8"));
  const gpu = parseGpuCsvLine(`${parsed?.name ?? ""}, ${parsed?.vram_total_mb ?? ""}`);
  if (!gpu || parsed?.accelerator !== "CUDA") {
    failBakeoff(LL04_GPU_ABORT_ES, "GPU_NOT_CONFIRMED");
  }
  return { ...gpu, accelerator: "CUDA" };
}
