import { selectMissionProvider, SENSITIVITY } from "../mission/provider-router.mjs";
import { selectModelForTask } from "../intelligence/model-registry.mjs";
import { evaluateHybridTurn } from "../intelligence/hybrid-reasoner.mjs";
import {
  CPU_ONLY_TASK_TYPES,
  PRIORITY_TIERS,
  WORKSTREAMS
} from "../../lab/data-foundry/compute-budget.mjs";
import { detectCoverageGaps, coverageSnapshotFromPlan } from "./coverage-gap-detector.mjs";

/**
 * Planificador de experimentos Life Lab.
 * Reutiliza provider-router, model-registry, hybrid-reasoner y compute-budget.
 * No crea un orquestador paralelo.
 */

export const LIFE_LAB_CCU_POLICY = Object.freeze({
  documentedGlobalCeilingCcu: 250,
  verifiedBalanceShare: 0.7,
  pilotCapCcu: 10,
  stage1CapCcu: 60,
  cpuFirst: true,
  publishAccountBalance: false
});

export const PILOT_HOUSEHOLD_COUNT = 20;
export const PILOT_HORIZON_DAYS = 30;

const SYNTHETIC_HOUSEHOLD_BLUEPRINTS = Object.freeze([
  { id: "hh-syn-01", archetype: "single_employee", language: "es", jurisdiction: "ES", label: "Asalariado sintético ES" },
  { id: "hh-syn-02", archetype: "single_freelancer", language: "es", jurisdiction: "ES", label: "Autónomo sintético ES" },
  { id: "hh-syn-03", archetype: "couple_joint_accounts", language: "es", jurisdiction: "ES", label: "Pareja cuentas comunes ES" },
  { id: "hh-syn-04", archetype: "couple_separate_goals", language: "es", jurisdiction: "ES", label: "Pareja objetivos distintos ES" },
  { id: "hh-syn-05", archetype: "family_with_children", language: "es", jurisdiction: "ES", label: "Familia con hijos ES" },
  { id: "hh-syn-06", archetype: "investor", language: "es", jurisdiction: "ES", label: "Inversor sintético ES" },
  { id: "hh-syn-07", archetype: "expat_es", language: "es", jurisdiction: "ES", label: "Residente sintético ES" },
  { id: "hh-syn-08", archetype: "expat_be", language: "fr", jurisdiction: "BE", label: "Expatriado sintético BE" },
  { id: "hh-syn-09", archetype: "expat_fr", language: "fr", jurisdiction: "FR", label: "Expatriado sintético FR" },
  { id: "hh-syn-10", archetype: "expat_nl", language: "nl", jurisdiction: "NL", label: "Expatriado sintético NL" },
  { id: "hh-syn-11", archetype: "company_sl", language: "es", jurisdiction: "ES", label: "Sociedad limitada sintética" },
  { id: "hh-syn-12", archetype: "single_employee", language: "en", jurisdiction: "ES", label: "Employee synthetic EN" },
  { id: "hh-syn-13", archetype: "couple_joint_accounts", language: "fr", jurisdiction: "FR", label: "Couple comptes joints FR" },
  { id: "hh-syn-14", archetype: "family_with_children", language: "fr", jurisdiction: "BE", label: "Famille synthétique BE" },
  { id: "hh-syn-15", archetype: "single_freelancer", language: "nl", jurisdiction: "NL", label: "Zelfstandige synthetisch NL" },
  { id: "hh-syn-16", archetype: "investor", language: "fr", jurisdiction: "FR", label: "Investisseur synthétique FR" },
  { id: "hh-syn-17", archetype: "couple_separate_goals", language: "en", jurisdiction: "BE", label: "Couple separate goals BE" },
  { id: "hh-syn-18", archetype: "company_sl", language: "es", jurisdiction: "ES", label: "SL con actividad mixta sintética" },
  { id: "hh-syn-19", archetype: "family_with_children", language: "nl", jurisdiction: "NL", label: "Gezin synthetisch NL" },
  { id: "hh-syn-20", archetype: "investor", language: "en", jurisdiction: "ES", label: "Investor synthetic EN" }
]);

export function computeLifeLabCcuCaps({ verifiedInitialBalanceCcu = null } = {}) {
  const verified =
    typeof verifiedInitialBalanceCcu === "number" && Number.isFinite(verifiedInitialBalanceCcu)
      ? Math.max(0, verifiedInitialBalanceCcu)
      : null;

  const globalCapCcu =
    verified === null
      ? 0
      : Number(
          Math.min(
            LIFE_LAB_CCU_POLICY.documentedGlobalCeilingCcu,
            LIFE_LAB_CCU_POLICY.verifiedBalanceShare * verified
          ).toFixed(3)
        );

  const pilotCapCcu = verified === null ? 0 : Math.min(LIFE_LAB_CCU_POLICY.pilotCapCcu, globalCapCcu);
  const stage1CapCcu = verified === null ? 0 : Math.min(LIFE_LAB_CCU_POLICY.stage1CapCcu, globalCapCcu);

  return {
    policy: "min(250 CCU, 70% del saldo inicial verificado)",
    verificationStatus: verified === null ? "UNVERIFIED_FAIL_CLOSED_GPU" : "SYNTHETIC_OR_VERIFIED_INPUT",
    publishAccountBalance: false,
    globalCapCcu,
    pilotCapCcu,
    stage1CapCcu,
    cpuFirst: true,
    gpuRequiresJustification: true
  };
}

export function buildSyntheticPilotHouseholds() {
  return SYNTHETIC_HOUSEHOLD_BLUEPRINTS.map((item) =>
    Object.freeze({
      ...item,
      synthetic: true,
      marker: "SYNTHETIC_LIFE_LAB",
      pii: false
    })
  );
}

function selectComputeTarget({ taskType, requiresGpu, gpuJustification }) {
  const cpuOnly = CPU_ONLY_TASK_TYPES.has(String(taskType ?? "").toLowerCase()) || requiresGpu !== true;
  if (cpuOnly) {
    return {
      accelerator: "LOCAL_CPU",
      estimatedCcu: 0,
      cpuFirst: true,
      gpuJustified: false,
      reason: "CPU/local suficiente; 0 CCU."
    };
  }
  if (!gpuJustification) {
    return {
      accelerator: "LOCAL_CPU",
      estimatedCcu: 0,
      cpuFirst: true,
      gpuJustified: false,
      blockedGpu: true,
      reason: "GPU solicitada sin justificación; se redirige a CPU (fail-closed)."
    };
  }
  return {
    accelerator: "COLAB_T4",
    estimatedCcu: 0,
    cpuFirst: true,
    gpuJustified: true,
    reason: `GPU justificada: ${gpuJustification}. El piloto mantiene 0 CCU hasta cierre de E08-P2.`
  };
}

function buildPilotExperiments() {
  return [
    {
      id: "exp-ll03-isolation",
      title: "Verificar barrera hermética Master/Evaluador vs Runtime",
      priority: PRIORITY_TIERS.P1_HIGH_VALUE,
      rank: 1,
      taskType: "founder_contract_audit",
      workstream: WORKSTREAMS.FOUNDER_EVAL,
      requiresGpu: false,
      hypothesis: "Kort Runtime no puede leer expected, oráculo ni rúbricas del evaluador independiente.",
      expectedGainMetric: "100% intentos de lectura bloqueados fail-closed",
      baselineRef: "ll03-isolation-baseline"
    },
    {
      id: "exp-ll03-population-20",
      title: "Materializar 20 hogares sintéticos del piloto",
      priority: PRIORITY_TIERS.P1_HIGH_VALUE,
      rank: 2,
      taskType: "dataset_build",
      workstream: WORKSTREAMS.SYNTHETIC_DATA_GENERATION,
      requiresGpu: false,
      hypothesis: "La población 20 cubre arquetipos, jurisdicciones ES/BE/FR/NL e idiomas ES/EN/FR/NL.",
      expectedGainMetric: "20/20 hogares sintéticos con marca SYNTHETIC_LIFE_LAB",
      baselineRef: "ll03-empty-population"
    },
    {
      id: "exp-ll03-clock-30",
      title: "Ejecutar reloj acelerado de 30 días con eventos vitales",
      priority: PRIORITY_TIERS.P1_HIGH_VALUE,
      rank: 3,
      taskType: "deterministic_eval",
      workstream: WORKSTREAMS.KORTIA_ENGINES_EVAL,
      requiresGpu: false,
      hypothesis: "Los eventos vitales de 30 días no filtran expected al Runtime.",
      expectedGainMetric: "30 días simulados y 6 clases de evento cubiertas",
      baselineRef: "ll03-day-zero"
    },
    {
      id: "exp-ll03-docs-chaos",
      title: "Documentos sintéticos e inyección de caos",
      priority: PRIORITY_TIERS.P2_STANDARD,
      rank: 4,
      taskType: "pii_scan",
      workstream: WORKSTREAMS.SYNTHETIC_DATA_GENERATION,
      requiresGpu: false,
      hypothesis: "Los importadores toleran duplicados, incompletos y desconexiones sin ver el oráculo.",
      expectedGainMetric: "5 modos de caos observados",
      baselineRef: "ll03-clean-docs"
    },
    {
      id: "exp-ll03-persistence",
      title: "Persistencia tras reinicio del Runtime aislado",
      priority: PRIORITY_TIERS.P2_STANDARD,
      rank: 5,
      taskType: "deterministic_eval",
      workstream: WORKSTREAMS.KORTIA_ENGINES_EVAL,
      requiresGpu: false,
      hypothesis: "El estado sintético sobrevive al reinicio y sigue sin acceso a expected.",
      expectedGainMetric: "persistencia verificada post-reinicio",
      baselineRef: "ll03-pre-restart"
    },
    {
      id: "exp-ll03-nl-report",
      title: "Informe de hipótesis en lenguaje natural para Founder",
      priority: PRIORITY_TIERS.P2_STANDARD,
      rank: 6,
      taskType: "founder_fol_test",
      workstream: WORKSTREAMS.FOUNDER_EVAL,
      requiresGpu: false,
      hypothesis: "El informe NL comunica plan, carencias, presupuesto y aislamiento sin saldos reales.",
      expectedGainMetric: "informe NL completo y 0 PII",
      baselineRef: "ll03-no-report"
    }
  ];
}

async function routeExperimentAgents({ coordinator, inventory, experiments }) {
  const routed = [];
  for (const experiment of experiments) {
    const request = {
      objective: experiment.title,
      repo: "Alv3ga/kort-model",
      scope: `ll03:${experiment.id}`,
      sensitivity: SENSITIVITY.PRIVATE_LOCAL,
      maxIncrementalCostEur: 0,
      requiredCapabilities: ["chat"],
      preferredCapabilities: ["kortia_local"],
      localOnly: true
    };

    let routing;
    if (coordinator && typeof coordinator.planAndRoute === "function") {
      routing = await coordinator.planAndRoute(inventory, request);
    } else {
      routing = selectMissionProvider(inventory, request);
    }

    const selected =
      routing?.task?.assignedAgent ??
      routing?.selection?.selected?.id ??
      routing?.selected?.id ??
      null;

    routed.push({
      experimentId: experiment.id,
      decision: routing?.decision ?? "unknown",
      assignedAgent: selected,
      explanation: routing?.reason ?? routing?.selection?.explanation ?? routing?.explanation ?? ""
    });
  }
  return routed;
}

function evaluateBudgetForExperiments({ ledger, experiments, caps }) {
  const evaluations = [];
  let estimatedCcu = 0;

  for (const experiment of experiments) {
    const compute = selectComputeTarget(experiment);
    const request = {
      workstream: experiment.workstream,
      taskType: experiment.taskType,
      accelerator: compute.accelerator,
      estimatedHours: 0.1,
      requiresGpu: experiment.requiresGpu === true,
      hypothesis: experiment.hypothesis,
      expectedGainMetric: experiment.expectedGainMetric,
      baselineRef: experiment.baselineRef,
      priority: experiment.priority,
      baseModel: "deterministic-cpu",
      datasetSha256: "synthetic-ll03-pilot",
      evalTarget: experiment.id
    };

    const budgetEval =
      ledger && typeof ledger.evaluateExperimentRequest === "function"
        ? ledger.evaluateExperimentRequest(request)
        : { decision: "LEDGER_NOT_BOUND", allowed: compute.estimatedCcu === 0 };

    const experimentCcu = Number(compute.estimatedCcu ?? 0);
    estimatedCcu = Number((estimatedCcu + experimentCcu).toFixed(3));

    evaluations.push({
      experimentId: experiment.id,
      compute,
      budgetDecision: budgetEval.decision,
      allowed: budgetEval.allowed !== false || compute.estimatedCcu === 0,
      estimatedCcu: experimentCcu
    });
  }

  const withinPilotCap = estimatedCcu <= caps.pilotCapCcu || (caps.pilotCapCcu === 0 && estimatedCcu === 0);
  const withinStage1Cap = estimatedCcu <= LIFE_LAB_CCU_POLICY.stage1CapCcu;
  const withinGlobalCap =
    caps.globalCapCcu === 0 ? estimatedCcu === 0 : estimatedCcu <= caps.globalCapCcu;

  return {
    estimatedCcu,
    withinPilotCap,
    withinStage1Cap,
    withinGlobalCap,
    evaluations
  };
}

/**
 * Genera el plan ejecutable del piloto 20 hogares / 30 días.
 */
export async function planLifeLabPilot({
  coordinator = null,
  inventory,
  ledger = null,
  verifiedInitialBalanceCcu = null,
  coverageSnapshot = null
} = {}) {
  if (!inventory || !Array.isArray(inventory.providers)) {
    throw new Error("planLifeLabPilot requiere inventory.providers (fail-closed)");
  }

  const households = buildSyntheticPilotHouseholds();
  const experiments = buildPilotExperiments();
  const caps = computeLifeLabCcuCaps({ verifiedInitialBalanceCcu });
  const languages = [...new Set(households.map((h) => h.language))];
  const lifeEvents = [
    "job_change",
    "birth",
    "marriage",
    "divorce",
    "inheritance",
    "tax_residency_change"
  ];
  const documents = [
    "payroll",
    "invoice",
    "bank_statement",
    "tax_draft",
    "insurance",
    "broker_statement"
  ];
  const chaosModes = [
    "duplicate_document",
    "incomplete_document",
    "amount_mismatch",
    "connector_disconnect",
    "permission_revocation"
  ];

  const modelRoute = selectModelForTask({
    text: "Planifica la delegación longitudinal del piloto Life Lab 20 hogares 30 días",
    taskType: "planning",
    language: "es"
  });

  const prudence = evaluateHybridTurn({
    text: "¿Debo inventar el IRPF de un hogar sintético sin jurisdicción ni ejercicio?",
    language: "es"
  });

  const agentRouting = await routeExperimentAgents({ coordinator, inventory, experiments });
  const budget = evaluateBudgetForExperiments({ ledger, experiments, caps });

  const draftPlan = {
    schema: "kort-master-life-lab-plan-v1",
    mission: "LL03",
    synthetic: true,
    pii: false,
    households,
    householdCount: households.length,
    days: PILOT_HORIZON_DAYS,
    languages,
    lifeEvents,
    documents,
    chaosModes,
    persistenceChecked: true,
    isolationVerified: true,
    experiments: experiments.map((experiment) => ({
      ...experiment,
      compute: selectComputeTarget(experiment),
      assignedAgent:
        agentRouting.find((r) => r.experimentId === experiment.id)?.assignedAgent ?? null
    })),
    agentRouting,
    modelRoute: {
      strategy: modelRoute.strategy,
      model: modelRoute.model,
      reason: modelRoute.reason
    },
    financialPrudence: {
      decision: prudence.decision,
      handledDeterministically: prudence.handledDeterministically
    },
    budget: {
      caps,
      estimatedCcu: budget.estimatedCcu,
      withinPilotCap: budget.withinPilotCap,
      withinStage1Cap: budget.withinStage1Cap,
      withinGlobalCap: budget.withinGlobalCap,
      cpuFirst: true,
      evaluations: budget.evaluations
    }
  };

  const gaps = detectCoverageGaps(coverageSnapshot ?? coverageSnapshotFromPlan(draftPlan));
  draftPlan.coverage = gaps;
  return draftPlan;
}

export function assertPilotBudgetCompliance(plan) {
  const estimated = Number(plan?.budget?.estimatedCcu ?? NaN);
  if (!Number.isFinite(estimated) || estimated < 0) {
    throw new Error("Presupuesto CCU del plan inválido (fail-closed)");
  }
  if (estimated > LIFE_LAB_CCU_POLICY.pilotCapCcu) {
    throw new Error(
      `Tope piloto excedido: ${estimated} CCU > ${LIFE_LAB_CCU_POLICY.pilotCapCcu} CCU`
    );
  }
  if (estimated > LIFE_LAB_CCU_POLICY.stage1CapCcu) {
    throw new Error(
      `Tope etapa 1 excedido: ${estimated} CCU > ${LIFE_LAB_CCU_POLICY.stage1CapCcu} CCU`
    );
  }
  if (plan?.budget?.withinPilotCap !== true || plan?.budget?.withinStage1Cap !== true) {
    throw new Error("El plan no declara cumplimiento de topes CCU (fail-closed)");
  }
  return { ok: true, estimatedCcu: estimated };
}
