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
import {
  LL_TAXONOMY_ALIASES_V1,
  detectCoverageGaps,
  getCanonicalTaxonomyGlossary,
  normalizeArchetypeLabels,
  normalizeChaosModeLabels,
  normalizeDocumentLabels,
  normalizeLifeEventLabels
} from "../src/master/coverage-gap-detector.mjs";
import {
  LIFE_LAB_CCU_POLICY,
  assertPilotBudgetCompliance,
  computeLifeLabCcuCaps
} from "../src/master/experiment-planner.mjs";
import {
  LL05_BLOCKING_METRIC_KEYS,
  serializeLl05ExchangeEnvelope,
  toLl05ExchangeEnvelope
} from "../src/master/ll05-exchange-envelope.mjs";
import {
  LL_TAXONOMY_ALIASES_V1 as exportedAliases,
  toLl05ExchangeEnvelope as exportedSerializer
} from "../src/master/index.mjs";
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
    () => boundary.readPath(SEALED_SPLIT),
    () => boundary.readPath("lab/eval/blind_test/cases.jsonl"),
    () => boundary.readPath("lab/eval/blind-test/cases.jsonl")
  ];

  for (const probe of probes) {
    assert.throws(probe, (error) => {
      assert.equal(error instanceof IsolationBreachError, true);
      assert.equal(error.failClosed, true);
      return true;
    });
  }

  assert.equal(isSealedEvaluatorPath(SEALED_SPLIT), true);
  assert.equal(isSealedEvaluatorPath("lab/eval/blind_test/holdout.jsonl"), true);
  assert.equal(isSealedEvaluatorPath("tmp/blind-test/oracle.json"), true);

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

const NATIVE_LL01_LL02_SNAPSHOT = Object.freeze({
  households: Array.from({ length: 20 }, (_, index) => ({
    id: `LL-HH-${String(index).padStart(4, "0")}`,
    archetype: index % 2 === 0 ? "single+salaried" : "couple_mixed_accounts",
    archetypes:
      index % 2 === 0
        ? ["single", "salaried"]
        : ["couple_mixed_accounts", "family_with_children", "investor"],
    language: ["es", "en", "fr", "nl"][index % 4]
  })),
  days: 30,
  archetypes: [
    "single",
    "salaried",
    "autonomo",
    "couple_mixed_accounts",
    "family_with_children",
    "investor",
    "expat_es",
    "expat_be",
    "expat_fr",
    "expat_nl",
    "company_sl"
  ],
  languages: ["es", "en", "fr", "nl"],
  lifeEvents: ["job_change", "birth", "marriage", "divorce", "inheritance", "migration", "death"],
  documents: [
    "nomina",
    "factura",
    "extracto_bancario",
    "declaracion_fiscal",
    "seguro",
    "cartera_dividendo",
    "tique",
    "hipoteca"
  ],
  chaosModes: [
    "duplicate",
    "incomplete_or_corrupt",
    "amount_mismatch",
    "connector_disconnect",
    "permission_revocation"
  ],
  persistenceChecked: true,
  isolationVerified: true
});

test("[LL03][FA-02] normaliza taxonomía nativa LL01/LL02 sin falsos positivos y sigue detectando huecos reales", () => {
  const glossary = getCanonicalTaxonomyGlossary();
  assert.equal(glossary.version, "LL_TAXONOMY_ALIASES_V1");
  assert.equal(LL_TAXONOMY_ALIASES_V1.archetypes.single, "single_employee");
  assert.equal(LL_TAXONOMY_ALIASES_V1.archetypes.salaried, "single_employee");
  assert.equal(LL_TAXONOMY_ALIASES_V1.archetypes.autonomo, "single_freelancer");
  assert.deepEqual(LL_TAXONOMY_ALIASES_V1.archetypes.couple_mixed_accounts, [
    "couple_joint_accounts",
    "couple_separate_goals"
  ]);
  assert.equal(LL_TAXONOMY_ALIASES_V1.lifeEvents.migration, "tax_residency_change");
  assert.equal(LL_TAXONOMY_ALIASES_V1.documents.nomina, "payroll");
  assert.equal(LL_TAXONOMY_ALIASES_V1.chaosModes.duplicate, "duplicate_document");
  assert.equal(exportedAliases.version, "LL_TAXONOMY_ALIASES_V1");

  assert.deepEqual(normalizeArchetypeLabels(["single", "salaried"]).sort(), ["single_employee"]);
  assert.deepEqual(normalizeArchetypeLabels(["autonomo"]), ["single_freelancer"]);
  assert.deepEqual(normalizeArchetypeLabels(["couple_mixed_accounts"]).sort(), [
    "couple_joint_accounts",
    "couple_separate_goals"
  ]);
  assert.deepEqual(normalizeLifeEventLabels(["migration"]), ["tax_residency_change"]);
  assert.deepEqual(normalizeDocumentLabels(["nomina", "factura", "extracto_bancario"]), [
    "payroll",
    "invoice",
    "bank_statement"
  ]);
  assert.deepEqual(normalizeChaosModeLabels(["duplicate", "incomplete_or_corrupt"]), [
    "duplicate_document",
    "incomplete_document"
  ]);

  const nativeGaps = detectCoverageGaps(NATIVE_LL01_LL02_SNAPSHOT);
  const taxonomyKinds = new Set(["archetype", "language", "life_event", "document", "chaos"]);
  assert.equal(nativeGaps.gaps.filter((gap) => taxonomyKinds.has(gap.kind)).length, 0);
  assert.equal(nativeGaps.complete, true);

  const canonicalGaps = detectCoverageGaps({
    ...NATIVE_LL01_LL02_SNAPSHOT,
    archetypes: [
      "single_employee",
      "single_freelancer",
      "couple_joint_accounts",
      "couple_separate_goals",
      "family_with_children",
      "investor",
      "expat_es",
      "expat_be",
      "expat_fr",
      "expat_nl",
      "company_sl"
    ],
    lifeEvents: ["job_change", "birth", "marriage", "divorce", "inheritance", "tax_residency_change"],
    documents: ["payroll", "invoice", "bank_statement", "tax_draft", "insurance", "broker_statement"],
    chaosModes: [
      "duplicate_document",
      "incomplete_document",
      "amount_mismatch",
      "connector_disconnect",
      "permission_revocation"
    ]
  });
  assert.equal(canonicalGaps.complete, true);

  const missingEnglish = detectCoverageGaps({
    ...NATIVE_LL01_LL02_SNAPSHOT,
    languages: ["es", "fr", "nl"]
  });
  assert.equal(missingEnglish.complete, false);
  assert.equal(missingEnglish.gaps.some((gap) => gap.kind === "language" && gap.missing === "en"), true);
  assert.equal(missingEnglish.gaps.filter((gap) => taxonomyKinds.has(gap.kind)).length, 1);

  const missingPayroll = detectCoverageGaps({
    ...NATIVE_LL01_LL02_SNAPSHOT,
    documents: ["factura", "extracto_bancario", "declaracion_fiscal", "seguro", "cartera_dividendo"]
  });
  assert.equal(missingPayroll.gaps.some((gap) => gap.kind === "document" && gap.missing === "payroll"), true);
});

test("[LL03][FA-03] serializa un sobre ll05.lifelab.exchange.v1 determinista y fail-closed", () => {
  const households = Array.from({ length: 20 }, (_, index) => ({
    id: `LL-HH-${String(index).padStart(4, "0")}`,
    archetype: index === 0 ? "single+salaried" : "investor",
    marker: "SYNTHETIC_LIFE_LAB",
    metrics: {
      persistence_ok: true,
      isolation_ok: true,
      privacy_ok: true,
      engine_accuracy_ok: true,
      mobile_journey_ok: true,
      desktop_journey_ok: true,
      isolation_no_leak: true
    }
  }));
  const input = {
    households,
    defects: [],
    seed: 20261221,
    days: 30,
    runId: "LL03-RUN-20261221",
    productSha: "666f019791ff2f9701d3e1c4856167315cc539b4",
    isolationVerified: true,
    persistenceChecked: true
  };

  const envelope = toLl05ExchangeEnvelope(input);
  const again = toLl05ExchangeEnvelope(input);
  assert.equal(typeof exportedSerializer, "function");
  assert.equal(envelope.schema_version, "ll05.lifelab.exchange.v1");
  assert.equal(envelope.producer, "kort-model.ll03");
  assert.equal(envelope.synthetic_only, true);
  assert.equal(envelope.synthetic_marker, "SYNTHETIC_LIFE_LAB");
  assert.equal(envelope.pii_present, false);
  assert.equal(envelope.households.length, 20);
  assert.equal(envelope.households[0].household_id, "LL-HH-0000");
  assert.equal(envelope.households[0].archetype, "single_employee");
  assert.equal(envelope.population.households.length, 20);
  assert.equal(Array.isArray(envelope.defects), true);
  for (const key of LL05_BLOCKING_METRIC_KEYS) {
    assert.equal(typeof envelope.households[0].metrics[key], "boolean");
    assert.equal(envelope.households[0].metrics[key], true);
  }
  assert.equal(envelope.households[0].metrics.isolation_no_leak, true);
  assert.equal(envelope.households[0].isolation_no_leak, true);
  assert.match(envelope.evidence.hashes.envelope, /^[0-9a-f]{64}$/);
  assert.equal(envelope.evidence.hashes.envelope, again.evidence.hashes.envelope);
  assert.equal(serializeLl05ExchangeEnvelope(input), serializeLl05ExchangeEnvelope(input));
  assert.equal(JSON.stringify(envelope).includes("@"), false);

  assert.throws(() => toLl05ExchangeEnvelope({ ...input, productSha: "no-sha" }), /fail-closed/);
  assert.throws(
    () =>
      toLl05ExchangeEnvelope({
        ...input,
        households: [{ id: "LL-HH-0000", archetype: "investor", marker: "REAL_DATA" }]
      }),
    /fail-closed/
  );
});

test("[LL03][FA-06] planLifeLabPilot acepta manifiesto LL01 y usa blueprints solo como fallback", async () => {
  const ll01Population = {
    id: "LL-POP-20261221-20",
    seed: 20261221,
    householdCount: 20,
    isSyntheticFixture: true,
    syntheticMarker: "SYNTHETIC_LIFE_LAB",
    households: Array.from({ length: 20 }, (_, index) => ({
      id: `LL-HH-${String(index).padStart(4, "0")}`,
      archetype: index === 1 ? "single+autonomo" : "single+salaried",
      archetypes:
        index === 1
          ? ["single", "autonomo"]
          : index === 3
            ? ["couple_mixed_accounts", "salaried"]
            : ["single", "salaried", "investor", "family_with_children", "expat_es", "expat_be", "expat_fr", "expat_nl", "company_sl"],
      identities: [{ preferences: { language: ["es", "fr", "nl"][index % 3] } }],
      jurisdiction: { country: "ES" },
      isSyntheticFixture: true,
      syntheticMarker: "SYNTHETIC_LIFE_LAB"
    }))
  };

  await withMaster(async (master) => {
    const fallback = await master.planPilot({ verifiedInitialBalanceCcu: 100 });
    assert.equal(fallback.populationSource, "ll03_fallback_blueprints");
    assert.equal(fallback.households[0].id, "hh-syn-01");

    const injected = await master.planPilot({
      verifiedInitialBalanceCcu: 100,
      population: ll01Population
    });
    assert.equal(injected.populationSource, "ll01_manifest");
    assert.equal(injected.householdCount, 20);
    assert.equal(injected.households[0].id, "LL-HH-0000");
    assert.equal(injected.households[19].id, "LL-HH-0019");
    assert.equal(injected.households.every((household) => household.id.startsWith("LL-HH-")), true);
    assert.equal(injected.households.some((household) => household.id.startsWith("hh-syn-")), false);
    assert.equal(injected.seed, 20261221);
    assert.equal(injected.languages.includes("en"), false);
    assert.equal(injected.coverage.gaps.some((gap) => gap.kind === "language" && gap.missing === "en"), true);

    const envelope = master.helpers.toLl05ExchangeEnvelope({
      plan: injected,
      productSha: "666f019791ff2f9701d3e1c4856167315cc539b4",
      isolationVerified: true,
      persistenceChecked: true
    });
    assert.equal(envelope.households[0].household_id, "LL-HH-0000");
    assert.equal(envelope.schema_version, "ll05.lifelab.exchange.v1");
  });
});

test("[LL03][FA-07] bloquea fail-closed rutas selladas blind_test y blind-test", () => {
  const vault = createIndependentEvaluatorVault({ cases: SYNTHETIC_CASES });
  const boundary = createRuntimeIsolationBoundary({ vault });
  for (const sealed of ["secrets/blind_test.jsonl", "vault/blind-test/expected.json"]) {
    assert.equal(isSealedEvaluatorPath(sealed), true);
    assert.throws(() => boundary.readPath(sealed), (error) => {
      assert.equal(error instanceof IsolationBreachError, true);
      assert.equal(error.failClosed, true);
      assert.equal(error.code, "RUNTIME_SEALED_PATH_BLOCKED");
      return true;
    });
  }
  assert.equal(isSealedEvaluatorPath("lab/public/synthetic-fixture.json"), false);
});
