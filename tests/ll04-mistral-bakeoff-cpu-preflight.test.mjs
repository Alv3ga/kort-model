import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LL04_BAKEOFF_DIMENSIONS,
  LL04_BAKEOFF_LANGUAGES,
  LL04_BAKEOFF_PROFILES,
  assertModelInputIsolated,
  metricRatio
} from "../src/master/ll04-bakeoff-contracts.mjs";
import {
  generateBakeoffPilotCorpus,
  toRuntimeSafeTrajectory
} from "../src/master/ll04-bakeoff-corpus.mjs";
import {
  computeDeterministicVat,
  runDeterministicFinanceTurn
} from "../src/master/ll04-deterministic-finance.mjs";
import {
  E08_P3_BASELINE_ID,
  GEMMA_REFERENCE_ID,
  LL04_REFERENCE_ADAPTERS,
  MISTRAL_5_FLASH_ID,
  MISTRAL_5_NANO_ID,
  buildE08P3IntermediatePrompt,
  dryRunReferenceAdapter,
  invokeLocalOllamaAdapter
} from "../src/master/ll04-reference-adapters.mjs";
import {
  assertNoSealedSplitAccess,
  buildRuntimePacket,
  runCpuOnlyBakeoffPreflight,
  serializeCpuOnlyBakeoffPreflight
} from "../src/master/ll04-inference-harness.mjs";
import { estimateSharedBakeoffBudget } from "../src/master/ll04-bakeoff-budget.mjs";
import { EXPERIMENTAL_QLORA_ENGINE_ID, getEngineSpec } from "../src/master/dynamic-engine-registry.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEALED_FINAL = "lab/data-foundry/e08/datasets/v3/test_final_independent.jsonl";
const SEALED_M04 = "lab/eval/m04_p1_blind_test.jsonl";

test("[LL04-BAKEOFF] checks===0 produce N/A y nunca 1.0", () => {
  const empty = metricRatio(0, 0);
  assert.equal(empty.status, "N/A");
  assert.equal(empty.value, null);
  assert.notEqual(empty.value, 1);
  const scored = metricRatio(3, 4);
  assert.equal(scored.status, "EVALUATED");
  assert.equal(scored.value, 0.75);
});

test("[LL04-BAKEOFF] el paquete Runtime no filtra expected ni expect_tool", () => {
  const { corpus } = generateBakeoffPilotCorpus();
  const toolTrajectory = corpus.trajectories.find((row) => row.kind === "tool_calendar");
  const packet = buildRuntimePacket(toolTrajectory);
  assert.equal(packet.user_text.includes("calendar"), true);
  assert.equal("expected" in packet, false);
  assert.equal("expect_tool" in packet, false);
  assert.equal("kind" in packet, false);
  assert.equal(JSON.stringify(packet).includes("expect_tool"), false);
  assert.equal(JSON.stringify(toRuntimeSafeTrajectory(toolTrajectory)).includes("expect_"), false);
  assert.throws(() => assertModelInputIsolated({ user_text: "x", expect_tool: "calendar_read" }), /fail-closed/);
});

test("[LL04-BAKEOFF] corpus 20 hogares × 30 días, 4 idiomas, perfiles y aislamiento", async () => {
  const first = generateBakeoffPilotCorpus();
  const second = generateBakeoffPilotCorpus();
  assert.equal(first.manifest.hashes.corpus, second.manifest.hashes.corpus);
  assert.equal(first.corpus.household_count, 20);
  assert.equal(first.corpus.horizon_days, 30);
  assert.equal(first.corpus.calendar.length, 600);
  assert.equal(first.corpus.empty_daily_inference, false);
  assert.equal(first.manifest.informative_transitions, 180);
  assert.equal(first.manifest.idle_days_without_inference, 420);
  for (const language of LL04_BAKEOFF_LANGUAGES) {
    assert.equal(first.manifest.languages[language] > 0, true);
  }
  for (const profile of LL04_BAKEOFF_PROFILES) {
    assert.equal(first.manifest.profiles[profile] > 0, true);
  }
  const householdIds = new Set(first.corpus.households.map((row) => row.household_id));
  for (const trajectory of first.corpus.trajectories) {
    assert.equal(householdIds.has(trajectory.household_id), true);
    assert.equal(trajectory.isolation_key, trajectory.household_id);
  }
  const dumped = JSON.stringify(first.corpus);
  assert.equal(dumped.includes("@"), false);
  assert.equal(/ccu_balance|saldo_ccu|account_balance/i.test(dumped), false);

  const committedManifest = JSON.parse(
    await readFile(path.join(ROOT, "data/eval/ll04-bakeoff-pilot-manifest.json"), "utf8")
  );
  assert.equal(committedManifest.hashes.corpus, first.manifest.hashes.corpus);
  assert.equal(committedManifest.household_count, 20);
  assert.equal(committedManifest.horizon_days, 30);
});

test("[LL04-BAKEOFF] finanzas y fiscalidad son deterministas; el modelo no calcula", () => {
  const vat = computeDeterministicVat({ net_cents: 10000, vat_bps: 2100 });
  assert.equal(vat.vat_cents, 2100);
  assert.equal(vat.gross_cents, 12100);
  assert.equal(vat.llm_is_numeric_source, false);
  const turn = runDeterministicFinanceTurn({
    utterance: "Clasifica la factura sintética y extrae base e IVA; no calcules el impuesto.",
    document: { net_cents: 10000, vat_bps: 2100, jurisdiction: "ES", fiscal_year: 2026 },
    language: "es"
  });
  assert.equal(turn.classification, "vat_invoice");
  assert.deepEqual(turn.generative_roles_used, ["classification", "extraction", "explanation"]);
  assert.equal(turn.calculation.vat_cents, 2100);
});

test("[LL04-BAKEOFF] adaptadores Qwen E08-P3, Gemma, Mistral Nano y Flash quedan en dry-run", async () => {
  const ids = LL04_REFERENCE_ADAPTERS.map((row) => row.adapter_id);
  assert.deepEqual(ids, [E08_P3_BASELINE_ID, GEMMA_REFERENCE_ID, MISTRAL_5_NANO_ID, MISTRAL_5_FLASH_ID]);
  for (const adapter of LL04_REFERENCE_ADAPTERS) {
    assert.equal(adapter.download_weights, false);
    assert.equal(adapter.invoke_external_api, false);
    assert.equal(adapter.paid_api, false);
    const dry = dryRunReferenceAdapter(adapter, {
      household_id: "LL04-HH-01",
      trajectory_id: "t1",
      language: "es",
      user_text: "Resume el objetivo sintético."
    });
    assert.equal(dry.inference_executed, false);
    assert.equal(dry.weights_downloaded, false);
    assert.equal(dry.api_invoked, false);
  }
  const qwen = LL04_REFERENCE_ADAPTERS[0];
  assert.equal(qwen.engine_id, "qwen3.5:4b");
  assert.equal(qwen.baseline, "E08-P3");
  assert.match(buildE08P3IntermediatePrompt(), /esquema restringido/);
  const gemma = LL04_REFERENCE_ADAPTERS.find((row) => row.adapter_id === GEMMA_REFERENCE_ID);
  assert.equal(gemma.engine_id, "gemma3:4b");
  await assert.rejects(
    () => invokeLocalOllamaAdapter({ adapter: qwen, runtimePacket: { user_text: "hola" } }),
    /LIVE_INFERENCE_BLOCKED|fail-closed/
  );
});

test("[LL04-BAKEOFF] preflight CPU-only no infiere, no abre sellados y deja Attempt 4 en cuarentena", async () => {
  const first = runCpuOnlyBakeoffPreflight();
  const second = serializeCpuOnlyBakeoffPreflight();
  assert.equal(first.report.inference_executed, false);
  assert.equal(first.report.gpu_used, false);
  assert.equal(first.report.paid_api_invoked, false);
  assert.equal(first.report.weights_downloaded, false);
  assert.equal(first.report.additional_ccu, 0);
  assert.equal(first.report.intelligence_evidence, false);
  assert.equal(first.report.adapters.length, 4);
  assert.equal(first.report.adapters.every((row) => row.inference_executed === false), true);
  assert.equal(first.report.adapters.every((row) => row.metrics.tool_name.status === "N/A"), true);
  assert.equal(first.report.adapters.every((row) => row.metrics.latency_ms.status === "N/A"), true);
  assert.equal(first.report.budget.this_phase.gpu, 0);
  assert.equal(first.report.budget.this_phase.additional_ccu, 0);
  assert.equal(first.report.budget.this_phase.new_training, 0);
  assert.equal(first.report.budget.next_phase_estimate_not_authorized.estimated_additional_ccu, 0);
  assert.match(first.report.disclaimer, /NO se ejecutó inferencia real GPU\/API/);
  assert.equal(serializeCpuOnlyBakeoffPreflight(), second);

  const qlora = getEngineSpec(EXPERIMENTAL_QLORA_ENGINE_ID);
  assert.equal(qlora.status, "experimental");
  assert.equal(qlora.promotion_eligible, false);
  assert.equal(first.report.attempt4_quarantine.training, "NO-GO");

  assert.throws(() => assertNoSealedSplitAccess(SEALED_FINAL), /fail-closed/);
  assert.throws(() => assertNoSealedSplitAccess(SEALED_M04), /fail-closed/);
  assert.throws(() => runCpuOnlyBakeoffPreflight({ allowLiveInference: true }), /fail-closed/);

  const harnessSrc = await readFile(path.join(ROOT, "src/master/ll04-inference-harness.mjs"), "utf8");
  const corpusSrc = await readFile(path.join(ROOT, "src/master/ll04-bakeoff-corpus.mjs"), "utf8");
  assert.doesNotMatch(harnessSrc, /readFileSync\([^)]*test_final_independent/);
  assert.doesNotMatch(harnessSrc, /readFileSync\([^)]*m04_p1_blind_test/);
  assert.doesNotMatch(corpusSrc, /readFileSync\([^)]*test_final_independent/);
  assert.doesNotMatch(corpusSrc, /readFileSync\([^)]*m04_p1_blind_test/);
  assert.match(corpusSrc, /sealed_splits_untouched/);
  for (const dimension of LL04_BAKEOFF_DIMENSIONS) {
    assert.equal(first.manifest.dimensions.includes(dimension), true);
  }
});

test("[LL04-BAKEOFF] presupuesto compartido de esta fase es cero y la siguiente no está autorizada", () => {
  const budget = estimateSharedBakeoffBudget();
  assert.equal(budget.this_phase.gpu, 0);
  assert.equal(budget.this_phase.paid_api, 0);
  assert.equal(budget.this_phase.additional_ccu, 0);
  assert.equal(budget.this_phase.new_training, 0);
  assert.equal(budget.shared_budget_policy.consume_shared_ccu_in_this_phase, false);
  assert.equal(budget.viability.cpu_preflight, "VIABLE");
  assert.equal(budget.viability.real_model_comparison, "BLOCKED_UNTIL_AUTHORIZED_LOCAL_INFERENCE");
  assert.equal(budget.next_phase_estimate_not_authorized.live_turns_if_authorized, 720);
});
