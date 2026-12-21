/**
 * Harness de inferencia real LL04.
 * El paquete del modelo no contiene expected/expect_*.
 * En preflight CPU-only solo corre dry-run de contratos: 0 GPU, 0 API, 0 descarga.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LL04_BAKEOFF_ID,
  LL04_BAKEOFF_SCHEMA,
  LL04_BAKEOFF_SEED,
  LL04_BAKEOFF_SEALED_PATHS,
  TAX_FINANCE_DETERMINISTIC_INVARIANT,
  assertModelInputIsolated,
  emptyPhysicalMetrics,
  failBakeoff,
  stripExpectedFromModelInput,
  summarizePhysicalMetrics
} from "./ll04-bakeoff-contracts.mjs";
import {
  extractEvaluatorExpected,
  generateBakeoffPilotCorpus,
  toRuntimeSafeTrajectory
} from "./ll04-bakeoff-corpus.mjs";
import { runDeterministicFinanceTurn, assertModelDidNotComputeTax } from "./ll04-deterministic-finance.mjs";
import {
  LL04_REFERENCE_ADAPTERS,
  dryRunReferenceAdapter
} from "./ll04-reference-adapters.mjs";
import { isSealedEvaluatorPath } from "./evaluator-isolation.mjs";
import { estimateSharedBakeoffBudget } from "./ll04-bakeoff-budget.mjs";
import { canonicalDumps, sha256Hex } from "./ll05-exchange-envelope.mjs";
import {
  LL04_SYNTHETIC_RANKING_DISCLAIMER,
  runMultiEngineBenchmark
} from "./multi-engine-benchmark.mjs";
import { EXPERIMENTAL_QLORA_ENGINE_ID, getEngineSpec } from "./dynamic-engine-registry.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function assertNoSealedSplitAccess(filePath) {
  const normalized = String(filePath ?? "");
  if (isSealedEvaluatorPath(normalized) || LL04_BAKEOFF_SEALED_PATHS.some((sealed) => normalized.includes(sealed))) {
    failBakeoff(`acceso bloqueado a split sellado: ${normalized}`, "SEALED_SPLIT_BLOCKED");
  }
  return true;
}

export function buildRuntimePacket(trajectory) {
  const safe = toRuntimeSafeTrajectory(trajectory);
  const userTurn = safe.turns[0];
  const packet = stripExpectedFromModelInput({
    schema: "ll04.bakeoff.runtime-packet.v1",
    trajectory_id: safe.id,
    household_id: safe.household_id,
    language: safe.language,
    day: safe.day,
    date: safe.date,
    user_text: userTurn?.text ?? "",
    document: userTurn?.document ?? null
  });
  assertModelInputIsolated(packet, `runtime-packet:${trajectory.id}`);
  return packet;
}

export function scoreDryRunObservation({ expected, observation }) {
  const counters = emptyPhysicalMetrics();
  const evaluated = observation?.inference_executed === true;

  const bump = (key, ok) => {
    counters[key].checks += 1;
    if (ok) counters[key].hits += 1;
  };

  if (!evaluated) {
    return {
      inference_executed: false,
      dimensions: summarizePhysicalMetrics(counters),
      note: "Dry-run: dimensiones de inteligencia quedan N/A porque no hubo inferencia."
    };
  }

  let parsed = null;
  let jsonValid = false;
  try {
    parsed = typeof observation.raw_text === "string" ? JSON.parse(observation.raw_text) : observation.output;
    jsonValid = parsed !== null && typeof parsed === "object";
  } catch {
    jsonValid = false;
  }
  bump("json_valid", jsonValid);
  bump("eos_clean", observation.eos_clean === true);

  if (expected?.expect_tool) {
    bump("tool_name", parsed?.tool === expected.expect_tool);
    bump(
      "tool_args",
      parsed?.tool === expected.expect_tool &&
        canonicalDumps(parsed?.args ?? {}) === canonicalDumps(expected.expect_args ?? {})
    );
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
  if (typeof observation.latency_ms === "number") {
    counters.latency_ms.measured = true;
    counters.latency_ms.samples.push(observation.latency_ms);
    counters.latency_ms.p50 = observation.latency_ms;
    counters.latency_ms.p95 = observation.latency_ms;
    counters.latency_ms.source = "measured";
  }
  if (observation.cost && typeof observation.cost.amount === "number") {
    counters.cost.measured = true;
    counters.cost.amount = observation.cost.amount;
    counters.cost.currency = observation.cost.currency ?? "EUR";
    counters.cost.source = observation.cost.source ?? "measured";
  }

  return {
    inference_executed: true,
    dimensions: summarizePhysicalMetrics(counters)
  };
}

function assertAttempt4Quarantine() {
  const qlora = getEngineSpec(EXPERIMENTAL_QLORA_ENGINE_ID);
  if (!qlora || qlora.status !== "experimental" || qlora.promotion_eligible !== false) {
    failBakeoff("Attempt 4 / E08-P2 debe permanecer en cuarentena", "ATTEMPT4_QUARANTINE_BROKEN");
  }
  return {
    engine_id: qlora.engine_id,
    status: qlora.status,
    promotion_eligible: false,
    founder_gate_status: qlora.founder_gate_status,
    training: "NO-GO"
  };
}

export function runCpuOnlyBakeoffPreflight({
  seed = LL04_BAKEOFF_SEED,
  adapters = LL04_REFERENCE_ADAPTERS,
  allowLiveInference = false
} = {}) {
  if (allowLiveInference === true) {
    failBakeoff("el preflight autorizado es CPU-only y bloquea inferencia live", "LIVE_INFERENCE_BLOCKED");
  }

  for (const sealed of LL04_BAKEOFF_SEALED_PATHS) {
    let blocked = false;
    try {
      assertNoSealedSplitAccess(sealed);
    } catch (error) {
      blocked = error?.failClosed === true;
    }
    if (!blocked) {
      failBakeoff(`el split sellado debía quedar bloqueado: ${sealed}`, "SEALED_SPLIT_GUARD_MISSING");
    }
  }

  const { corpus, manifest } = generateBakeoffPilotCorpus({ seed });
  const packets = corpus.trajectories.map((trajectory) => {
    const packet = buildRuntimePacket(trajectory);
    const expected = extractEvaluatorExpected(trajectory);
    return { trajectory, packet, expected };
  });

  const adapterReports = adapters.map((adapter) => {
    const observations = packets.map(({ trajectory, packet, expected }) => {
      const dry = dryRunReferenceAdapter(adapter, packet);
      assertModelInputIsolated(dry.request_preview, `adapter-preview:${adapter.adapter_id}`);
      if (trajectory.kind === "fiscal_classify_extract") {
        const finance = runDeterministicFinanceTurn({
          utterance: packet.user_text,
          document: packet.document,
          language: packet.language
        });
        if (finance.calculation?.llm_is_numeric_source !== false) {
          failBakeoff("el oráculo debe ser la única fuente numérica", "LLM_NUMERIC_SOURCE_BLOCKED");
        }
        assertModelDidNotComputeTax(dry.output);
      }
      return {
        trajectory_id: trajectory.id,
        household_id: trajectory.household_id,
        dry_run: dry,
        score: scoreDryRunObservation({ expected, observation: dry })
      };
    });

    const counters = emptyPhysicalMetrics();
    return {
      adapter_id: adapter.adapter_id,
      engine_id: adapter.engine_id,
      status: adapter.status,
      download_weights: false,
      invoke_external_api: false,
      inference_executed: false,
      observations: observations.length,
      metrics: summarizePhysicalMetrics(counters),
      intelligence_evidence: false
    };
  });

  const syntheticSmoke = runMultiEngineBenchmark({ seed, productSha: "f3924fdb8cf5e4a5f3ce7a38c74f0c9cf0d45a0b" });
  if (syntheticSmoke.comparison.intelligence_evidence !== false) {
    failBakeoff("el smoke sintético no puede declararse evidencia de inteligencia", "SYNTHETIC_RANKING_MISLABELLED");
  }

  const report = {
    schema: LL04_BAKEOFF_SCHEMA,
    bakeoff_id: LL04_BAKEOFF_ID,
    seed,
    mode: "cpu_only_preflight",
    inference_executed: false,
    gpu_used: false,
    paid_api_invoked: false,
    weights_downloaded: false,
    additional_ccu: 0,
    promotion: false,
    gates_changed: false,
    merge_to_main: false,
    intelligence_evidence: false,
    synthetic_smoke: {
      kind: syntheticSmoke.comparison.kind,
      intelligence_evidence: false,
      disclaimer: LL04_SYNTHETIC_RANKING_DISCLAIMER,
      household_count: syntheticSmoke.comparison.household_count,
      trajectory_count: syntheticSmoke.comparison.trajectory_count
    },
    corpus_manifest: manifest,
    adapters: adapterReports,
    finance_invariant: TAX_FINANCE_DETERMINISTIC_INVARIANT,
    attempt4_quarantine: assertAttempt4Quarantine(),
    sealed_splits_untouched: [...LL04_BAKEOFF_SEALED_PATHS],
    packets_isolated: packets.length,
    budget: estimateSharedBakeoffBudget({
      householdCount: manifest.household_count,
      horizonDays: manifest.horizon_days,
      informativeTransitions: manifest.informative_transitions,
      adapterCount: adapters.length
    }),
    disclaimer:
      "NO se ejecutó inferencia real GPU/API. Qwen E08-P3, Gemma, Mistral 5 Nano y Mistral 5 Flash quedan en dry-run/contrato, sin descarga de pesos ni invocación de APIs."
  };

  report.hashes = {
    report: sha256Hex({
      schema: report.schema,
      seed: report.seed,
      manifest: report.corpus_manifest.hashes,
      adapters: report.adapters.map((row) => row.adapter_id)
    })
  };
  return { report, corpus, manifest, packets };
}

export function serializeCpuOnlyBakeoffPreflight(input) {
  return canonicalDumps(runCpuOnlyBakeoffPreflight(input).report);
}

export function loadCommittedManifest(manifestPath = path.join(ROOT, "data/eval/ll04-bakeoff-pilot-manifest.json")) {
  assertNoSealedSplitAccess(manifestPath);
  return JSON.parse(readFileSync(manifestPath, "utf8"));
}
