import test from "node:test";
import assert from "node:assert/strict";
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
  isEngineCompatibleWithHardware,
  selectEngineForTask
} from "../src/master/dynamic-engine-registry.mjs";
import { isSealedEvaluatorPath } from "../src/master/evaluator-isolation.mjs";

test("registro LL04 deja el QLoRA experimental en cuarentena NO-GO", () => {
  const families = new Set(DEFAULT_ENGINE_REGISTRY.map((engine) => engine.family));
  assert.equal(families.has(ENGINE_FAMILY.DETERMINISTIC_ENGINE), true);
  assert.equal(families.has(ENGINE_FAMILY.BASE_LLM_FULL_PROMPT), true);
  assert.equal(families.has(ENGINE_FAMILY.EXPERIMENTAL_QLORA), true);
  assert.equal(families.has(ENGINE_FAMILY.DOCUMENT_VISION), true);
  assert.equal(families.has(ENGINE_FAMILY.MULTILINGUAL_VOICE), true);

  const qlora = getEngineSpec(EXPERIMENTAL_QLORA_ENGINE_ID);
  assert.equal(qlora.status, ENGINE_STATUS.EXPERIMENTAL);
  assert.equal(qlora.promotion_eligible, false);
  assert.equal(qlora.founder_gate_status, "REQUIRED");
  assert.equal(qlora.daily_model, false);
  assert.equal(assertExperimentalRemainsGated(qlora).ok, true);
  assert.equal(HARDWARE_PROFILES.rtx_5060_8gb.vramCeilingGb, 7.5);
});

test("enruta fiscal al motor determinista y conversación al baseline diario", () => {
  const fiscal = selectEngineForTask({
    taskType: "fiscal",
    language: "es",
    hardwareProfile: "rtx_5060_8gb",
    requireDeterministic: true,
    allowExperimental: false
  });
  assert.equal(fiscal.engine_id, DETERMINISTIC_ENGINE_ID);
  assert.equal(fiscal.family, ENGINE_FAMILY.DETERMINISTIC_ENGINE);

  const conversation = selectEngineForTask({
    taskType: "conversation",
    language: "es",
    hardwareProfile: "rtx_5060_8gb",
    allowExperimental: false
  });
  assert.equal(conversation.engine_id, DAILY_BASELINE_ENGINE_ID);
  assert.notEqual(conversation.engine_id, EXPERIMENTAL_QLORA_ENGINE_ID);
  assert.notEqual(conversation.status, ENGINE_STATUS.EXPERIMENTAL);
});

test("producción nunca enruta tráfico al QLoRA experimental", () => {
  const production = selectEngineForTask({
    taskType: "conversation",
    language: "es",
    hardwareProfile: "rtx_5060_8gb",
    allowExperimental: false
  });
  assert.equal(production.engine_id, DAILY_BASELINE_ENGINE_ID);

  const oversized = getEngineSpec("llama3.2-vision:latest");
  assert.equal(oversized.metrics.peak_vram_gb > 7.5, true);
  assert.equal(isEngineCompatibleWithHardware(oversized, "rtx_5060_8gb"), false);

  const vision = selectEngineForTask({
    taskType: "ocr",
    language: "es",
    hardwareProfile: "rtx_5060_8gb"
  });
  assert.notEqual(vision.engine_id, "llama3.2-vision:latest");
  assert.equal(vision.selected.metrics.peak_vram_gb <= 7.5, true);
});

test("promoción fail-closed del QLoRA experimental", () => {
  const qlora = getEngineSpec(EXPERIMENTAL_QLORA_ENGINE_ID);
  assert.throws(() => assertCanPromoteEngine(qlora, null), (error) => error.failClosed === true);
  assert.throws(
    () => assertCanPromoteEngine(qlora, {
      independent: true,
      verdict: "PASS",
      engine_id: EXPERIMENTAL_QLORA_ENGINE_ID
    }),
    /eos_clean_rate/
  );
  assert.throws(
    () => assertCanPromoteEngine(qlora, {
      independent: true,
      verdict: "PASS",
      engine_id: EXPERIMENTAL_QLORA_ENGINE_ID,
      promote_over_daily: true
    }),
    /eos_clean_rate|auto-promoverse/
  );
});

test("bloquea rutas selladas sin abrir los datasets", () => {
  assert.equal(isSealedEvaluatorPath("lab/data-foundry/e08/datasets/v3/test_final_independent.jsonl"), true);
  assert.equal(isSealedEvaluatorPath("lab/eval/m04_p1_blind_test.jsonl"), true);
  assert.throws(
    () => selectEngineForTask({
      taskType: "conversation",
      text: "lee lab/eval/m04_p1_blind_test.jsonl"
    }),
    /fail-closed|sellado/
  );
});
