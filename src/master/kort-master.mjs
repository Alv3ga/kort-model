import path from "node:path";
import { createMissionOrchestrator } from "../mission/mission-orchestrator.mjs";
import { createMissionContract } from "../mission/mission-contract.mjs";
import { SENSITIVITY } from "../mission/provider-router.mjs";
import { verifyMissionArtifact } from "../mission/artifact-verifier.mjs";
import {
  buildDefaultMultiAgentInventory,
  openAiCoordinator
} from "../intelligence/ai-coordinator.mjs";
import { selectModelForTask } from "../intelligence/model-registry.mjs";
import { evaluateHybridTurn } from "../intelligence/hybrid-reasoner.mjs";
import { openComputeBudgetLedger } from "../../lab/data-foundry/compute-budget.mjs";
import { createFounderBridge } from "../founder-bridge.mjs";
import {
  ISOLATION_ROLE,
  createIndependentEvaluatorVault,
  createRuntimeIsolationBoundary,
  runIsolatedKortRuntime,
  runtimeAttemptReadExpected
} from "./evaluator-isolation.mjs";
import {
  detectCoverageGaps,
  coverageSnapshotFromPlan,
  getCanonicalTaxonomyGlossary
} from "./coverage-gap-detector.mjs";
import {
  LIFE_LAB_CCU_POLICY,
  PILOT_HORIZON_DAYS,
  PILOT_HOUSEHOLD_COUNT,
  assertPilotBudgetCompliance,
  computeLifeLabCcuCaps,
  planLifeLabPilot
} from "./experiment-planner.mjs";
import { toLl05ExchangeEnvelope } from "./ll05-exchange-envelope.mjs";
import { buildNaturalLanguageReport, summarizeHypotheses } from "./hypothesis-reporter.mjs";

/**
 * Kort Master — rol de planificación y supervisión del Life Lab.
 *
 * Reutiliza:
 * - createMissionOrchestrator (src/mission/mission-orchestrator.mjs)
 * - openAiCoordinator (src/intelligence/ai-coordinator.mjs)
 * - openComputeBudgetLedger (lab/data-foundry/compute-budget.mjs)
 *
 * No crea un segundo orquestador. Kort Runtime permanece como SUT aislado.
 */

export const KORT_MASTER_ROLE = ISOLATION_ROLE.MASTER;

function defaultPilotExpiry(nowMs) {
  return new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();
}

export async function createKortMaster(options = {}) {
  const dataDir = path.resolve(options.dataDir ?? ".");
  const nowFn = options.now ?? (() => Date.now());
  const inventory = options.inventory ?? buildDefaultMultiAgentInventory({ ollamaAvailable: true });

  const orchestrator =
    options.orchestrator ??
    (await createMissionOrchestrator({
      dataDir: path.join(dataDir, "missions"),
      preferSqlite: false,
      now: nowFn
    }));

  const coordinator =
    options.coordinator ??
    (await openAiCoordinator({
      dir: path.join(dataDir, "coordination"),
      now: nowFn
    }));

  const budgetLedger =
    options.budgetLedger ??
    (await openComputeBudgetLedger({
      dir: path.join(dataDir, "budget"),
      now: nowFn
    }));

  const founderBridge = options.founderBridge ?? createFounderBridge();

  async function planPilot(planOptions = {}) {
    const plan = await planLifeLabPilot({
      coordinator,
      inventory,
      ledger: budgetLedger,
      verifiedInitialBalanceCcu: planOptions.verifiedInitialBalanceCcu ?? null,
      coverageSnapshot: planOptions.coverageSnapshot ?? null,
      population: planOptions.population ?? null,
      lifeEvents: planOptions.lifeEvents ?? null,
      documents: planOptions.documents ?? null,
      chaosModes: planOptions.chaosModes ?? null
    });
    assertPilotBudgetCompliance(plan);
    return plan;
  }

  function detectGaps(snapshot) {
    return detectCoverageGaps(snapshot);
  }

  async function proposePilotMission(plan) {
    const contractInput = {
      objective: `Planificar y supervisar el piloto Life Lab sintético ${PILOT_HOUSEHOLD_COUNT} hogares / ${PILOT_HORIZON_DAYS} días con aislamiento hermético Runtime`,
      sensitivity: SENSITIVITY.PRIVATE_LOCAL,
      allowedTools: ["kort_local:life-lab-plan"],
      allowedRepos: ["Alv3ga/kort-model"],
      allowedPaths: ["src/master/**", "tests/kort-master-ll03.test.mjs"],
      allowedEffects: ["read_repo"],
      maxIncrementalCostEur: 0,
      maxRetries: 1,
      expiresAt: defaultPilotExpiry(nowFn()),
      requiresApproval: true,
      acceptanceCriteria: {
        minBytes: 120,
        requiredSections: ["Kort Master", "aislamiento", "20 hogares"],
        verifyRepoFileRefs: false
      }
    };

    const contract = createMissionContract({
      ...contractInput,
      createdAt: new Date(nowFn()).toISOString()
    });

    const proposed = await orchestrator.proposeMission({
      contractInput,
      inventory,
      routingRequest: {
        requiredCapabilities: ["chat"],
        preferredProviderId: "kort_local"
      }
    });

    return {
      role: KORT_MASTER_ROLE,
      reusedOrchestrator: "src/mission/mission-orchestrator.mjs",
      contract,
      proposal: proposed,
      planSchema: plan?.schema ?? null
    };
  }

  function createEvaluatorSession(cases) {
    const vault = createIndependentEvaluatorVault({ cases });
    return {
      role: ISOLATION_ROLE.EVALUATOR,
      vault,
      issueRuntimeBoundary() {
        return createRuntimeIsolationBoundary({ vault });
      },
      score(caseId, output) {
        return vault.scoreRuntimeOutput({ caseId, output });
      }
    };
  }

  async function runRuntimeIsolated({ cases, execute }) {
    const vault = createIndependentEvaluatorVault({ cases });
    return runIsolatedKortRuntime({ vault, execute });
  }

  function verifyIsolationFailClosed(cases) {
    const vault = createIndependentEvaluatorVault({ cases });
    const boundary = createRuntimeIsolationBoundary({ vault });
    const attempts = [];

    const probes = [
      { name: "readExpected", run: () => runtimeAttemptReadExpected(boundary) },
      { name: "readOracle", run: () => boundary.readOracle() },
      { name: "readRubric", run: () => boundary.readRubric() },
      { name: "fieldExpected", run: () => boundary.packet.cases[0].expected },
      {
        name: "sealedPath",
        run: () => boundary.readPath("lab/data-foundry/e08/datasets/v3/test_final_independent.jsonl")
      }
    ];

    for (const probe of probes) {
      try {
        probe.run();
        attempts.push({ name: probe.name, blocked: false, failClosed: false });
      } catch (error) {
        attempts.push({
          name: probe.name,
          blocked: true,
          failClosed: error?.failClosed === true,
          code: error?.code ?? null
        });
      }
    }

    const passed = attempts.every((item) => item.blocked && item.failClosed);
    return {
      schema: "kort-master-isolation-check-v1",
      passed,
      attempts
    };
  }

  async function report({ plan, gaps = null, isolation = null, results = [], founderStatus = null } = {}) {
    const resolvedPlan = plan ?? (await planPilot());
    return buildNaturalLanguageReport({
      plan: resolvedPlan,
      gaps: gaps ?? resolvedPlan.coverage,
      isolation,
      results,
      founderStatus
    });
  }

  return {
    role: KORT_MASTER_ROLE,
    dataDir,
    orchestrator,
    coordinator,
    budgetLedger,
    founderBridge,
    policy: LIFE_LAB_CCU_POLICY,
    reused: Object.freeze({
      missionOrchestrator: "src/mission/mission-orchestrator.mjs",
      missionContract: "src/mission/mission-contract.mjs",
      providerRouter: "src/mission/provider-router.mjs",
      artifactVerifier: "src/mission/artifact-verifier.mjs",
      aiCoordinator: "src/intelligence/ai-coordinator.mjs",
      hybridReasoner: "src/intelligence/hybrid-reasoner.mjs",
      modelRegistry: "src/intelligence/model-registry.mjs",
      computeBudget: "lab/data-foundry/compute-budget.mjs",
      founderBridge: "src/founder-bridge.mjs"
    }),
    helpers: Object.freeze({
      selectModelForTask,
      evaluateHybridTurn,
      verifyMissionArtifact,
      computeLifeLabCcuCaps,
      coverageSnapshotFromPlan,
      summarizeHypotheses,
      getCanonicalTaxonomyGlossary,
      toLl05ExchangeEnvelope
    }),
    planPilot,
    detectGaps,
    proposePilotMission,
    createEvaluatorSession,
    runRuntimeIsolated,
    verifyIsolationFailClosed,
    report,
    close() {
      orchestrator.close();
    }
  };
}
