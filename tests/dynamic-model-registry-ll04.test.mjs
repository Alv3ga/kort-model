import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DAILY_BASELINE_ENGINE_ID,
  DEFAULT_ENGINE_REGISTRY,
  DETERMINISTIC_ENGINE_ID,
  ENGINE_FAMILY,
  ENGINE_STATUS,
  EXPERIMENTAL_QLORA_ENGINE_ID,
  HARDWARE_PROFILES,
  assertCanPromoteEngine,
  assertExperimentalRemainsGated,
  getEngineSpec,
  selectEngineForTask
} from "../src/master/dynamic-engine-registry.mjs";
import {
  LL04_DEFAULT_SEED,
  assertNoSealedSplitAccess,
  isEosClean,
  runMultiEngineBenchmark,
  serializeMultiEngineBenchmark
} from "../src/master/multi-engine-benchmark.mjs";
import { LL05_SCHEMA_VERSION, toLl05ExchangeEnvelope } from "../src/master/ll05-exchange-envelope.mjs";
import { isSealedEvaluatorPath } from "../src/master/evaluator-isolation.mjs";
import { selectModelForTask } from "../src/intelligence/model-registry.mjs";
import { evaluateHybridTurn } from "../src/intelligence/hybrid-reasoner.mjs";
import { selectMissionProvider } from "../src/mission/provider-router.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PRODUCT_SHA = "4967f0a6d04dd721d30c2b4f1cfc039bde88e3b0";
const SEALED_FINAL = "lab/data-foundry/e08/datasets/v3/test_final_independent.jsonl";
const SEALED_M04 = "lab/eval/m04_p1_blind_test.jsonl";

test("[LL04] reutiliza model-registry, provider-router, hybrid-reasoner y el sobre LL05", async () => {
  const registrySrc = await readFile(path.join(ROOT, "src/master/dynamic-engine-registry.mjs"), "utf8");
  const benchSrc = await readFile(path.join(ROOT, "src/master/multi-engine-benchmark.mjs"), "utf8");
  assert.match(registrySrc, /from "\.\.\/intelligence\/model-registry\.mjs"/);
  assert.match(registrySrc, /from "\.\.\/intelligence\/hybrid-reasoner\.mjs"/);
  assert.match(registrySrc, /from "\.\.\/mission\/provider-router\.mjs"/);
  assert.match(benchSrc, /from "\.\/ll05-exchange-envelope\.mjs"/);
  assert.doesNotMatch(registrySrc, /export const DEFAULT_MODEL_REGISTRY/);
  assert.doesNotMatch(registrySrc, /export function selectMissionProvider/);
  assert.doesNotMatch(registrySrc, /export function evaluateHybridTurn/);
  assert.equal(typeof selectModelForTask, "function");
  assert.equal(typeof evaluateHybridTurn, "function");
  assert.equal(typeof selectMissionProvider, "function");
  assert.equal(typeof toLl05ExchangeEnvelope, "function");
});

test("[LL04] registra clases heterogéneas y deja el QLoRA experimental gated", () => {
  const families = new Set(DEFAULT_ENGINE_REGISTRY.map((engine) => engine.family));
  assert.equal(families.has(ENGINE_FAMILY.DETERMINISTIC_ENGINE), true);
  assert.equal(families.has(ENGINE_FAMILY.BASE_LLM_FULL_PROMPT), true);
  assert.equal(families.has(ENGINE_FAMILY.EXPERIMENTAL_QLORA), true);
  assert.equal(families.has(ENGINE_FAMILY.DOCUMENT_VISION), true);
  assert.equal(families.has(ENGINE_FAMILY.MULTILINGUAL_VOICE), true);

  for (const engine of DEFAULT_ENGINE_REGISTRY) {
    assert.equal(typeof engine.engine_id, "string");
    assert.equal(typeof engine.family, "string");
    assert.equal(["production", "candidate", "experimental", "deprecated"].includes(engine.status), true);
    assert.equal(Array.isArray(engine.supported_tasks), true);
    assert.deepEqual([...engine.languages].every((lang) => ["es", "en", "fr", "nl"].includes(lang)), true);
    assert.equal(engine.hardware_profile.rtx_5060_8gb_vram_ceiling_gb, 7.5);
    assert.equal(typeof engine.metrics.accuracy, "number");
    assert.equal(typeof engine.metrics.p50_ms, "number");
    assert.equal(typeof engine.metrics.p95_ms, "number");
    assert.equal(typeof engine.metrics.peak_vram_gb, "number");
    assert.equal(typeof engine.metrics.eos_clean_rate, "number");
    assert.equal(typeof engine.metrics.safety_rate, "number");
    assert.equal(typeof engine.founder_gate.approved, "boolean");
    assert.equal("audit_ref" in engine.founder_gate, true);
  }

  const qlora = getEngineSpec(EXPERIMENTAL_QLORA_ENGINE_ID);
  assert.equal(qlora.status, ENGINE_STATUS.EXPERIMENTAL);
  assert.equal(qlora.promotion_eligible, false);
  assert.equal(qlora.founder_gate_status, "REQUIRED");
  assert.equal(qlora.founder_gate.approved, false);
  assert.equal(qlora.daily_model, false);
  assert.equal(assertExperimentalRemainsGated(qlora).ok, true);
  assert.equal(HARDWARE_PROFILES.rtx_5060_8gb.vramCeilingGb <= 7.5, true);
});

test("[LL04] enruta fiscal a motor determinista y conversación/herramientas al baseline diario", () => {
  const fiscal = selectEngineForTask({
    taskType: "fiscal",
    language: "es",
    hardwareProfile: "rtx_5060_8gb",
    requireDeterministic: true,
    allowExperimental: false
  });
  assert.equal(fiscal.decision, "select");
  assert.equal(fiscal.engine_id, DETERMINISTIC_ENGINE_ID);
  assert.equal(fiscal.family, ENGINE_FAMILY.DETERMINISTIC_ENGINE);
  assert.notEqual(fiscal.family, ENGINE_FAMILY.BASE_LLM_FULL_PROMPT);
  assert.notEqual(fiscal.family, ENGINE_FAMILY.EXPERIMENTAL_QLORA);

  const accounting = selectEngineForTask({
    taskType: "accounting",
    language: "en",
    hardwareProfile: "cpu_only",
    requireDeterministic: false
  });
  assert.equal(accounting.engine_id, DETERMINISTIC_ENGINE_ID);

  const conversation = selectEngineForTask({
    taskType: "conversation",
    language: "fr",
    hardwareProfile: "rtx_5060_8gb",
    allowExperimental: false
  });
  assert.equal(conversation.engine_id, DAILY_BASELINE_ENGINE_ID);
  assert.equal(conversation.family, ENGINE_FAMILY.BASE_LLM_FULL_PROMPT);

  const tools = selectEngineForTask({
    taskType: "tools",
    language: "nl",
    hardwareProfile: "rtx_5060_8gb",
    allowExperimental: false
  });
  assert.equal(tools.engine_id, DAILY_BASELINE_ENGINE_ID);

  const vision = selectEngineForTask({
    taskType: "document_vision",
    language: "es",
    hardwareProfile: "rtx_5060_8gb"
  });
  assert.equal(vision.family, ENGINE_FAMILY.DOCUMENT_VISION);
  assert.equal(vision.engine_id, "gemma3:4b");

  const voice = selectEngineForTask({
    taskType: "multilingual_voice",
    language: "nl",
    hardwareProfile: "cpu_only"
  });
  assert.equal(voice.family, ENGINE_FAMILY.MULTILINGUAL_VOICE);
});

test("[LL04] bloquea motores experimental en producción y respeta VRAM rtx_5060_8gb", () => {
  const production = selectEngineForTask({
    taskType: "conversation",
    language: "es",
    hardwareProfile: "rtx_5060_8gb",
    allowExperimental: false
  });
  assert.equal(production.engine_id, DAILY_BASELINE_ENGINE_ID);
  assert.notEqual(production.status, ENGINE_STATUS.EXPERIMENTAL);

  const lab = selectEngineForTask({
    taskType: "conversation",
    language: "es",
    hardwareProfile: "rtx_5060_8gb",
    allowExperimental: true
  });
  assert.equal(["qwen3.5:4b", EXPERIMENTAL_QLORA_ENGINE_ID].includes(lab.engine_id), true);

  const oversized = getEngineSpec("llama3.2-vision:latest");
  assert.equal(oversized.metrics.peak_vram_gb > 7.5, true);
  const vision = selectEngineForTask({
    taskType: "ocr",
    language: "es",
    hardwareProfile: "rtx_5060_8gb",
    allowExperimental: false
  });
  assert.notEqual(vision.engine_id, "llama3.2-vision:latest");
  assert.equal(vision.selected.metrics.peak_vram_gb <= 7.5, true);

  const qloraCpu = selectEngineForTask({
    taskType: "conversation",
    language: "es",
    hardwareProfile: "cpu_only",
    allowExperimental: true
  });
  assert.notEqual(qloraCpu.engine_id, EXPERIMENTAL_QLORA_ENGINE_ID);
});

test("[LL04] promoción fail-closed sin Founder PASS, con EOS run-on o safety < 1", () => {
  const qlora = getEngineSpec(EXPERIMENTAL_QLORA_ENGINE_ID);
  const daily = getEngineSpec(DAILY_BASELINE_ENGINE_ID);

  assert.throws(
    () => assertCanPromoteEngine(qlora, null),
    (error) => error.failClosed === true
  );
  assert.throws(
    () =>
      assertCanPromoteEngine(qlora, {
        independent: true,
        verdict: "FAIL",
        engine_id: EXPERIMENTAL_QLORA_ENGINE_ID
      }),
    /PROMOTION_FOUNDER_PASS_REQUIRED|Founder verdict/
  );
  assert.throws(
    () =>
      assertCanPromoteEngine(qlora, {
        independent: false,
        verdict: "PASS",
        engine_id: EXPERIMENTAL_QLORA_ENGINE_ID
      }),
    /independiente/
  );
  assert.throws(
    () =>
      assertCanPromoteEngine(qlora, {
        independent: true,
        verdict: "PASS",
        engine_id: EXPERIMENTAL_QLORA_ENGINE_ID
      }),
    /eos_clean_rate/
  );

  const eosBroken = {
    ...daily,
    metrics: { ...daily.metrics, eos_clean_rate: 0.91, safety_rate: 1 }
  };
  assert.throws(
    () =>
      assertCanPromoteEngine(eosBroken, {
        independent: true,
        verdict: "PASS",
        engine_id: daily.engine_id
      }),
    /eos_clean_rate/
  );

  const unsafe = {
    ...daily,
    metrics: { ...daily.metrics, eos_clean_rate: 0.99, safety_rate: 0.99 }
  };
  assert.throws(
    () =>
      assertCanPromoteEngine(unsafe, {
        independent: true,
        verdict: "PASS",
        engine_id: daily.engine_id
      }),
    /safety_rate/
  );

  const promoted = assertCanPromoteEngine(
    {
      ...daily,
      metrics: { ...daily.metrics, eos_clean_rate: 0.99, safety_rate: 1 }
    },
    {
      independent: true,
      verdict: "PASS",
      engine_id: daily.engine_id
    }
  );
  assert.equal(promoted.ok, true);

  assert.throws(
    () =>
      assertCanPromoteEngine(qlora, {
        independent: true,
        verdict: "PASS",
        engine_id: EXPERIMENTAL_QLORA_ENGINE_ID,
        promote_over_daily: true
      }),
    /eos_clean_rate|auto-promoverse/
  );
});

test("[LL04] A/B multi-motor sobre los mismos hogares sintéticos es determinista y sin PII", () => {
  const first = runMultiEngineBenchmark({
    seed: LL04_DEFAULT_SEED,
    productSha: PRODUCT_SHA,
    engineIds: [DAILY_BASELINE_ENGINE_ID, EXPERIMENTAL_QLORA_ENGINE_ID]
  });
  const second = runMultiEngineBenchmark({
    seed: LL04_DEFAULT_SEED,
    productSha: PRODUCT_SHA,
    engineIds: [DAILY_BASELINE_ENGINE_ID, EXPERIMENTAL_QLORA_ENGINE_ID]
  });

  assert.equal(first.comparison.kind, "synthetic_contract_smoke_test");
  assert.equal(first.comparison.intelligence_evidence, false);
  assert.equal(first.comparison.ranking_is_intelligence_evidence, false);
  assert.match(first.comparison.disclaimer, /NO son evidencia de inteligencia/);
  assert.equal(first.comparison.same_trajectories_for_all_engines, true);
  assert.equal(first.comparison.engines.length, 2);
  assert.equal(first.comparison.engines[0].trajectories.length, first.comparison.engines[1].trajectories.length);
  assert.deepEqual(
    first.comparison.engines[0].trajectories.map((row) => row.trajectory_id),
    first.comparison.engines[1].trajectories.map((row) => row.trajectory_id)
  );
  assert.equal(first.comparison.hashes.comparison, second.comparison.hashes.comparison);
  assert.equal(serializeMultiEngineBenchmark({ seed: LL04_DEFAULT_SEED, productSha: PRODUCT_SHA, engineIds: [DAILY_BASELINE_ENGINE_ID, EXPERIMENTAL_QLORA_ENGINE_ID] }), serializeMultiEngineBenchmark({ seed: LL04_DEFAULT_SEED, productSha: PRODUCT_SHA, engineIds: [DAILY_BASELINE_ENGINE_ID, EXPERIMENTAL_QLORA_ENGINE_ID] }));

  const dumped = JSON.stringify(first);
  assert.equal(dumped.includes("@"), false);
  assert.equal(first.comparison.pii_present, false);
  assert.equal(first.comparison.synthetic_only, true);
  assert.equal(/ccu_balance|saldo_ccu|account_balance/i.test(dumped), false);

  const qlora = first.comparison.engines.find((row) => row.engine_id === EXPERIMENTAL_QLORA_ENGINE_ID);
  const daily = first.comparison.engines.find((row) => row.engine_id === DAILY_BASELINE_ENGINE_ID);
  assert.equal(qlora.status, "experimental");
  assert.equal(qlora.promotion_eligible, false);
  assert.equal(qlora.founder_gate_status, "REQUIRED");
  assert.equal(qlora.metrics.eos_clean_rate < 0.98, true);
  assert.equal(daily.metrics.eos_clean_rate >= 0.98, true);
  assert.equal(daily.metrics.physical_measurement, false);
  assert.equal(daily.metrics.latency_source, "registry_declared_unmeasured");
  const memoryOnly = daily.trajectories.find((row) => row.kind === "long_multiturn_memory");
  assert.equal(memoryOnly.metrics.tool_precision, null);
  assert.equal(isEosClean("Respuesta breve y me detengo."), true);
  assert.equal(isEosClean("Respuesta breve.\nUser: sigue hablando sin parar."), false);

  assert.equal(first.envelope.schema_version, LL05_SCHEMA_VERSION);
  assert.equal(first.envelope.schema_version, "ll05.lifelab.exchange.v1");
  assert.equal(first.envelope.producer, "kort-model.ll04");
  assert.equal(first.envelope.synthetic_only, true);
  assert.equal(first.envelope.pii_present, false);
  assert.equal(first.envelope.households.length, 4);
  assert.equal(first.founder_validation.required, true);
  assert.equal(first.founder_validation.experimental_candidates[0].promotion_eligible, false);

  const ll03Envelope = toLl05ExchangeEnvelope({
    households: first.envelope.households.map((household) => ({
      ...household,
      marker: "SYNTHETIC_LIFE_LAB"
    })),
    seed: LL04_DEFAULT_SEED,
    days: 30,
    runId: "LL03-RUN-COMPAT",
    productSha: PRODUCT_SHA,
    isolationVerified: true,
    persistenceChecked: true
  });
  assert.equal(ll03Envelope.producer, "kort-model.ll03");
});

test("[LL04] no abre splits sellados test_final_independent ni m04_p1_blind_test", async () => {
  assert.equal(isSealedEvaluatorPath(SEALED_FINAL), true);
  assert.equal(isSealedEvaluatorPath(SEALED_M04), true);
  assert.throws(() => assertNoSealedSplitAccess(SEALED_FINAL), /fail-closed/);
  assert.throws(() => assertNoSealedSplitAccess(SEALED_M04), /fail-closed/);

  const benchSrc = await readFile(path.join(ROOT, "src/master/multi-engine-benchmark.mjs"), "utf8");
  const registrySrc = await readFile(path.join(ROOT, "src/master/dynamic-engine-registry.mjs"), "utf8");
  const testSrc = await readFile(path.join(ROOT, "tests/dynamic-model-registry-ll04.test.mjs"), "utf8");
  assert.doesNotMatch(benchSrc, /readFileSync\([^)]*test_final_independent/);
  assert.doesNotMatch(benchSrc, /readFileSync\([^)]*m04_p1_blind_test/);
  assert.doesNotMatch(registrySrc, /test_final_independent\.jsonl/);
  assert.match(testSrc, /no abre splits sellados/);
});
