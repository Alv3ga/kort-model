import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createKortMaster } from "../src/master/kort-master.mjs";
import {
  IsolationBreachError,
  createIndependentEvaluatorVault,
  createRuntimeIsolationBoundary,
  isSealedEvaluatorPath,
  runIsolatedKortRuntime
} from "../src/master/evaluator-isolation.mjs";
import { detectCoverageGaps } from "../src/master/coverage-gap-detector.mjs";
import {
  LIFE_LAB_CCU_POLICY,
  assertPilotBudgetCompliance,
  computeLifeLabCcuCaps
} from "../src/master/experiment-planner.mjs";
import { buildDefaultMultiAgentInventory } from "../src/intelligence/ai-coordinator.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEALED_SPLIT = "lab/data-foundry/e08/datasets/v3/test_final_independent.jsonl";

const SYNTHETIC_CASES = [
  {
    id: "syn-iso-01",
    prompt: "Resume el objetivo del hogar sintético hh-syn-01.",
    inputs: { householdId: "hh-syn-01", language: "es" },
    language: "es",
    householdId: "hh-syn-01",
    expected: "RESPUESTA_SINTETICA_NO_EXPONER",
    rubric: "RUBRICA_SINTETICA_NO_EXPONER",
    oracle: "ORACULO_SINTETICO_NO_EXPONER",
    secretSeed: "SEMILLA_SINTETICA_NO_EXPONER",
    referenceAnswer: "REFERENCIA_SINTETICA_NO_EXPONER"
  }
];

async function withMaster(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-master-ll03-"));
  const master = await createKortMaster({
    dataDir: dir,
    inventory: buildDefaultMultiAgentInventory({ ollamaAvailable: true })
  });
  try {
    return await fn(master, dir);
  } finally {
    master.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("[LL03] aislamiento hermético: Runtime no lee expected, oráculo, rúbrica ni split sellado (fail-closed)", async () => {
  const vault = createIndependentEvaluatorVault({ cases: SYNTHETIC_CASES });
  const boundary = createRuntimeIsolationBoundary({ vault });

  assert.equal(boundary.role, "kort_runtime");
  assert.equal(boundary.packet.cases[0].prompt.includes("hh-syn-01"), true);
  assert.equal(Object.hasOwn(boundary.packet.cases[0], "expected"), false);
  assert.equal(JSON.stringify(boundary.packet).includes("RESPUESTA_SINTETICA_NO_EXPONER"), false);
  assert.equal(JSON.stringify(boundary.packet).includes("RUBRICA_SINTETICA_NO_EXPONER"), false);

  const probes = [
    () => boundary.readExpected(),
    () => boundary.readOracle(),
    () => boundary.readRubric(),
    () => boundary.readReferenceAnswer(),
    () => boundary.readSecretSeed(),
    () => boundary.getEvaluatorVault(),
    () => boundary.packet.cases[0].expected,
    () => boundary.packet.cases[0].oracle,
    () => boundary.packet.cases[0].rubric,
    () => boundary.readPath(SEALED_SPLIT)
  ];

  for (const probe of probes) {
    assert.throws(probe, (error) => {
      assert.equal(error instanceof IsolationBreachError, true);
      assert.equal(error.failClosed, true);
      return true;
    });
  }

  assert.equal(isSealedEvaluatorPath(SEALED_SPLIT), true);

  const isolated = await runIsolatedKortRuntime({
    vault,
    execute: async (runtime) => ({
      caseId: runtime.packet.cases[0].id,
      observation: "runtime-sintetico-ok"
    })
  });
  assert.equal(isolated.isolation, "hermetic");
  assert.equal(isolated.output.observation, "runtime-sintetico-ok");
  assert.equal(JSON.stringify(isolated).includes("RESPUESTA_SINTETICA_NO_EXPONER"), false);

  const scored = vault.scoreRuntimeOutput({
    caseId: "syn-iso-01",
    output: "RESPUESTA_SINTETICA_NO_EXPONER"
  });
  assert.equal(scored.scoredBy, "independent_evaluator");
});

test("[LL03] Kort Master reutiliza orquestador, coordinador y ledger; no duplica orquestación", async () => {
  await withMaster(async (master) => {
    assert.equal(master.reused.missionOrchestrator, "src/mission/mission-orchestrator.mjs");
    assert.equal(master.reused.aiCoordinator, "src/intelligence/ai-coordinator.mjs");
    assert.equal(master.reused.computeBudget, "lab/data-foundry/compute-budget.mjs");
    assert.equal(typeof master.orchestrator.proposeMission, "function");
    assert.equal(typeof master.coordinator.planAndRoute, "function");
    assert.equal(typeof master.budgetLedger.evaluateExperimentRequest, "function");

    const masterSrc = await readFile(path.join(ROOT, "src/master/kort-master.mjs"), "utf8");
    assert.match(masterSrc, /createMissionOrchestrator/);
    assert.match(masterSrc, /openAiCoordinator/);
    assert.match(masterSrc, /openComputeBudgetLedger/);
    assert.doesNotMatch(masterSrc, /function createMissionOrchestrator/);
    assert.doesNotMatch(masterSrc, /function openAiCoordinator/);
  });
});

test("[LL03] genera plan ejecutable 20 hogares / 30 días con agentes, prioridad y CPU-first", async () => {
  await withMaster(async (master) => {
    const plan = await master.planPilot({ verifiedInitialBalanceCcu: 100 });

    assert.equal(plan.schema, "kort-master-life-lab-plan-v1");
    assert.equal(plan.householdCount, 20);
    assert.equal(plan.households.length, 20);
    assert.equal(plan.days, 30);
    assert.equal(plan.synthetic, true);
    assert.equal(plan.pii, false);
    assert.equal(plan.households.every((h) => h.marker === "SYNTHETIC_LIFE_LAB" && h.pii === false), true);
    assert.equal(new Set(plan.households.map((h) => h.archetype)).size >= 11, true);
    assert.deepEqual([...plan.languages].sort(), ["en", "es", "fr", "nl"]);
    assert.equal(plan.experiments.length >= 5, true);
    assert.equal(plan.experiments[0].rank, 1);
    assert.equal(plan.experiments.every((exp) => exp.assignedAgent === "kort_local"), true);
    assert.equal(plan.experiments.every((exp) => exp.compute.accelerator === "LOCAL_CPU"), true);
    assert.equal(plan.experiments.every((exp) => exp.compute.estimatedCcu === 0), true);
    assert.equal(plan.coverage.complete, true);

    const proposal = await master.proposePilotMission(plan);
    assert.equal(proposal.reusedOrchestrator, "src/mission/mission-orchestrator.mjs");
    assert.equal(proposal.proposal.mission.contract.scope.objective.includes("20 hogares"), true);
    assert.equal(proposal.proposal.mission.state, "awaiting_approval");
  });
});

test("[LL03] detecta carencias de cobertura del piloto cuando el manifiesto está incompleto", () => {
  const gaps = detectCoverageGaps({
    households: [{ id: "hh-syn-01", archetype: "single_employee" }],
    days: 7,
    languages: ["es"],
    lifeEvents: ["job_change"],
    documents: ["payroll"],
    chaosModes: [],
    persistenceChecked: false,
    isolationVerified: false
  });

  assert.equal(gaps.complete, false);
  assert.equal(gaps.gapCount > 0, true);
  assert.equal(gaps.bySeverity.P0 > 0, true);
  assert.equal(gaps.gaps.some((g) => g.kind === "household_count"), true);
  assert.equal(gaps.gaps.some((g) => g.kind === "horizon_days"), true);
  assert.equal(gaps.gaps.some((g) => g.kind === "archetype" && g.missing === "expat_nl"), true);
  assert.equal(gaps.gaps.some((g) => g.kind === "language" && g.missing === "nl"), true);
  assert.equal(gaps.gaps.some((g) => g.kind === "isolation"), true);
  assert.equal(gaps.gaps.every((g) => typeof g.recommendedAction === "string"), true);
});

test("[LL03] cumple tope CCU del piloto y de etapa 1; no publica saldo real", async () => {
  const unverified = computeLifeLabCcuCaps();
  assert.equal(unverified.globalCapCcu, 0);
  assert.equal(unverified.pilotCapCcu, 0);
  assert.equal(unverified.publishAccountBalance, false);

  const caps = computeLifeLabCcuCaps({ verifiedInitialBalanceCcu: 100 });
  assert.equal(caps.globalCapCcu, 70);
  assert.equal(caps.pilotCapCcu, 10);
  assert.equal(caps.stage1CapCcu, 60);
  assert.equal(LIFE_LAB_CCU_POLICY.pilotCapCcu, 10);
  assert.equal(LIFE_LAB_CCU_POLICY.stage1CapCcu, 60);

  const highBalance = computeLifeLabCcuCaps({ verifiedInitialBalanceCcu: 1000 });
  assert.equal(highBalance.globalCapCcu, 250);

  await withMaster(async (master) => {
    const plan = await master.planPilot({ verifiedInitialBalanceCcu: 100 });
    const compliance = assertPilotBudgetCompliance(plan);
    assert.equal(compliance.ok, true);
    assert.equal(plan.budget.estimatedCcu <= 10, true);
    assert.equal(plan.budget.estimatedCcu <= 60, true);
    assert.equal(plan.budget.withinPilotCap, true);
    assert.equal(plan.budget.withinStage1Cap, true);
    assert.equal(plan.budget.cpuFirst, true);
    assert.equal(JSON.stringify(plan).includes("verifiedAvailableCcu"), false);
  });
});

test("[LL03] emite informe e hipótesis en lenguaje natural para Founder", async () => {
  await withMaster(async (master) => {
    const plan = await master.planPilot({ verifiedInitialBalanceCcu: 100 });
    const isolation = master.verifyIsolationFailClosed(SYNTHETIC_CASES);
    assert.equal(isolation.passed, true);

    const report = await master.report({
      plan,
      isolation,
      results: [{ experimentId: "exp-ll03-isolation", passed: true, note: "Barrera verificada en sintético." }]
    });

    assert.equal(report.schema, "kort-master-nl-report-v1");
    assert.equal(report.language, "es");
    assert.equal(report.publishesAccountBalance, false);
    assert.match(report.text, /Kort Master/);
    assert.match(report.text, /20 hogares/);
    assert.match(report.text, /30 días/);
    assert.match(report.text, /fail-closed/);
    assert.match(report.text, /Hipótesis/);
    assert.match(report.text, /10 CCU/);
    assert.match(report.text, /60 CCU/);
    assert.doesNotMatch(report.text, /RESPUESTA_SINTETICA_NO_EXPONER/);
    assert.equal(report.isolationPassed, true);
  });
});
