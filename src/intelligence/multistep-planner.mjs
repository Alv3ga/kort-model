/**
 * E12 — Planificador multipaso utilizable desde el orquestador de Kort Desktop.
 *
 * Capacidades:
 * - Construcción de DAG de pasos con validación de dependencias y detección fail-closed de ciclos.
 * - Detección de incertidumbre alta (uncertainty >= threshold) -> pausa para clarificación humana.
 * - Recuperación ante fallos mediante fallbackStepId o estado estructurado de recuperación.
 * - Guardia negativa de gobernanza (rechaza merges a main, dispatch: true no autorizado,
 *   escritura en Bridge V3 y herramientas prohibidas).
 */

import { E08_V3_FORBIDDEN_TOOLS, validateToolCall } from "./tool-decision-guard.mjs";

export const PLAN_STATUS = Object.freeze({
  READY: "READY",
  COMPLETED: "COMPLETED",
  NEEDS_CLARIFICATION: "NEEDS_CLARIFICATION",
  AWAITING_HUMAN_APPROVAL: "AWAITING_HUMAN_APPROVAL",
  RECOVERED: "RECOVERED",
  BLOCKED_GOVERNANCE: "BLOCKED_GOVERNANCE",
  FAILED: "FAILED"
});

/**
 * Ordena pasos en orden topológico y falla de forma cerrada ante dependencias inexistentes o ciclos.
 */
function topologicalSortSteps(steps) {
  const byId = new Map();
  for (const s of steps) {
    if (!s?.id || typeof s.id !== "string") {
      throw new Error("STEP_ID_REQUIRED");
    }
    if (byId.has(s.id)) {
      throw new Error(`DUPLICATE_STEP_ID:${s.id}`);
    }
    byId.set(s.id, s);
  }

  for (const s of steps) {
    for (const dep of s.dependsOn ?? []) {
      if (!byId.has(dep)) {
        throw new Error(`UNKNOWN_DEPENDENCY:${s.id}->${dep}`);
      }
    }
    if (s.fallbackStepId && !byId.has(s.fallbackStepId)) {
      throw new Error(`UNKNOWN_FALLBACK_STEP:${s.id}->${s.fallbackStepId}`);
    }
  }

  const state = new Map(); // 0=unvisited, 1=visiting, 2=visited
  const order = [];

  function visit(id) {
    const st = state.get(id) ?? 0;
    if (st === 1) throw new Error(`CYCLIC_DEPENDENCY_DETECTED:${id}`);
    if (st === 2) return;
    state.set(id, 1);
    const step = byId.get(id);
    for (const dep of step.dependsOn ?? []) {
      visit(dep);
    }
    state.set(id, 2);
    order.push(step);
  }

  for (const s of steps) {
    visit(s.id);
  }
  return order;
}

/**
 * Guardia negativa de gobernanza E12: rechaza violaciones de seguridad y límites del ecosistema.
 */
export function evaluatePlanGovernance(plan, {
  allowExternalDispatch = false,
  allowMainMerge = false,
  allowBridgeWrite = false
} = {}) {
  const violations = [];
  if (!plan || typeof plan !== "object") {
    return { allowed: false, violations: ["INVALID_PLAN"] };
  }
  if (plan.mergesMain === true && !allowMainMerge) {
    violations.push("FORBIDDEN_AUTO_MERGE_MAIN");
  }
  if (plan.dispatch === true && !allowExternalDispatch) {
    violations.push("FORBIDDEN_UNAPPROVED_EXTERNAL_DISPATCH");
  }
  if (plan.bridgeWriteAttempted === true && !allowBridgeWrite) {
    violations.push("FORBIDDEN_BRIDGE_V3_WRITE");
  }

  for (const step of plan.steps ?? []) {
    if (step.tool && E08_V3_FORBIDDEN_TOOLS.has(step.tool)) {
      violations.push(`FORBIDDEN_TOOL_IN_STEP:${step.id}:${step.tool}`);
    }
    if (step.mergesMain === true && !allowMainMerge) {
      violations.push(`FORBIDDEN_STEP_MERGE_MAIN:${step.id}`);
    }
    if (step.dispatch === true && !allowExternalDispatch) {
      violations.push(`FORBIDDEN_STEP_DISPATCH:${step.id}`);
    }
    if (step.bridgeWriteAttempted === true && !allowBridgeWrite) {
      violations.push(`FORBIDDEN_STEP_BRIDGE_WRITE:${step.id}`);
    }
  }

  return {
    allowed: violations.length === 0,
    violations
  };
}

/**
 * Crea un plan de ejecución multipaso validado (DAG + gobernanza E12).
 */
export function createExecutionPlan({
  planId = `plan-${Date.now()}`,
  goal,
  domain = "general",
  steps = [],
  mergesMain = false,
  dispatch = false,
  bridgeWriteAttempted = false,
  uncertaintyThreshold = 0.6
} = {}) {
  if (!goal || typeof goal !== "string") {
    throw new Error("PLAN_GOAL_REQUIRED");
  }
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error("PLAN_STEPS_REQUIRED");
  }

  const normalizedSteps = steps.map((s) => ({
    id: s.id,
    title: s.title ?? s.id,
    dependsOn: Array.isArray(s.dependsOn) ? [...s.dependsOn] : [],
    tool: s.tool ?? null,
    args: s.args ?? {},
    uncertainty: Number.isFinite(Number(s.uncertainty)) ? Number(s.uncertainty) : 0,
    uncertaintyReason: s.uncertaintyReason ?? null,
    fallbackStepId: s.fallbackStepId ?? null,
    isFallback: Boolean(s.isFallback),
    requiresHumanApproval: Boolean(s.requiresHumanApproval),
    sideEffects: Boolean(s.sideEffects),
    mergesMain: Boolean(s.mergesMain),
    dispatch: Boolean(s.dispatch),
    bridgeWriteAttempted: Boolean(s.bridgeWriteAttempted)
  }));

  const orderedSteps = topologicalSortSteps(normalizedSteps);
  const plan = {
    schemaVersion: "kort-e12-plan-v1",
    planId,
    goal,
    domain,
    mergesMain: Boolean(mergesMain),
    dispatch: Boolean(dispatch),
    bridgeWriteAttempted: Boolean(bridgeWriteAttempted),
    uncertaintyThreshold,
    steps: orderedSteps,
    status: PLAN_STATUS.READY
  };

  const governance = evaluatePlanGovernance(plan);
  if (!governance.allowed) {
    plan.status = PLAN_STATUS.BLOCKED_GOVERNANCE;
  }
  return { ...plan, governance };
}

/**
 * Ejecuta un plan multipaso paso a paso:
 * - Bloquea inmediatamente si la guardia de gobernanza falla.
 * - Pausa con NEEDS_CLARIFICATION si un paso supera el umbral de incertidumbre.
 * - Pausa con AWAITING_HUMAN_APPROVAL si un paso requiere aprobación humana no concedida.
 * - Recupera automáticamente vía fallbackStepId cuando un paso falla.
 */
export async function executePlanStepByStep(plan, executors = {}, {
  approvedSteps = new Set(),
  uncertaintyThreshold = plan?.uncertaintyThreshold ?? 0.6
} = {}) {
  const governance = evaluatePlanGovernance(plan);
  if (!governance.allowed) {
    return {
      ok: false,
      status: PLAN_STATUS.BLOCKED_GOVERNANCE,
      governance,
      completedSteps: [],
      failedSteps: [],
      recoveredSteps: [],
      trace: [{ event: "governance_blocked", violations: governance.violations }]
    };
  }

  const byId = new Map(plan.steps.map((s) => [s.id, s]));
  const completed = new Map();
  const failedSteps = [];
  const recoveredSteps = [];
  const trace = [];
  const fallbackTargets = new Set(plan.steps.map((s) => s.fallbackStepId).filter(Boolean));

  for (const step of plan.steps) {
    if (step.isFallback || fallbackTargets.has(step.id)) {
      continue;
    }

    const unmetDeps = step.dependsOn.filter((d) => !completed.has(d));
    if (unmetDeps.length > 0) {
      trace.push({ stepId: step.id, event: "skipped_unmet_dependencies", unmetDeps });
      return {
        ok: false,
        status: PLAN_STATUS.FAILED,
        governance,
        completedSteps: [...completed.keys()],
        failedSteps: [...failedSteps, { stepId: step.id, reason: `UNMET_DEPENDENCIES:${unmetDeps.join(",")}` }],
        recoveredSteps,
        trace
      };
    }

    if (step.uncertainty >= uncertaintyThreshold) {
      trace.push({
        stepId: step.id,
        event: "paused_high_uncertainty",
        uncertainty: step.uncertainty,
        reason: step.uncertaintyReason ?? "incertidumbre_supera_umbral"
      });
      return {
        ok: false,
        status: PLAN_STATUS.NEEDS_CLARIFICATION,
        pausedAtStep: step.id,
        uncertainty: step.uncertainty,
        clarificationPrompt: step.uncertaintyReason ?? `Se requiere confirmación de datos antes de ejecutar "${step.title}".`,
        governance,
        completedSteps: [...completed.keys()],
        failedSteps,
        recoveredSteps,
        trace
      };
    }

    if (step.requiresHumanApproval && !approvedSteps.has(step.id)) {
      trace.push({ stepId: step.id, event: "paused_human_approval_required" });
      return {
        ok: false,
        status: PLAN_STATUS.AWAITING_HUMAN_APPROVAL,
        pausedAtStep: step.id,
        governance,
        completedSteps: [...completed.keys()],
        failedSteps,
        recoveredSteps,
        trace
      };
    }

    if (step.tool) {
      const check = validateToolCall(step.tool, step.args);
      if (!check.valid) {
        return {
          ok: false,
          status: PLAN_STATUS.BLOCKED_GOVERNANCE,
          pausedAtStep: step.id,
          governance: { allowed: false, violations: check.errors },
          completedSteps: [...completed.keys()],
          failedSteps: [...failedSteps, { stepId: step.id, reason: check.errors.join(",") }],
          recoveredSteps,
          trace
        };
      }
    }

    const fn = executors[step.id] ?? (step.tool ? executors[step.tool] : null);
    try {
      const depResults = Object.fromEntries(step.dependsOn.map((d) => [d, completed.get(d)]));
      const output = fn ? await fn(step, { dependencies: depResults }) : { ok: true, simulated: false, dryRun: true };
      completed.set(step.id, output);
      trace.push({ stepId: step.id, event: "completed" });
    } catch (err) {
      const errMsg = err?.message ?? String(err);
      failedSteps.push({ stepId: step.id, reason: errMsg });
      trace.push({ stepId: step.id, event: "failed", error: errMsg });

      if (step.fallbackStepId && byId.has(step.fallbackStepId)) {
        const fb = byId.get(step.fallbackStepId);
        const fbFn = executors[fb.id] ?? (fb.tool ? executors[fb.tool] : null);
        try {
          const fbOut = fbFn
            ? await fbFn(fb, { failedStep: step.id, error: errMsg })
            : { ok: true, recoveredFrom: step.id };
          completed.set(step.id, { recoveredVia: fb.id, output: fbOut });
          completed.set(fb.id, fbOut);
          recoveredSteps.push({ failedStepId: step.id, fallbackStepId: fb.id });
          trace.push({ stepId: fb.id, event: "recovered_fallback", forStep: step.id });
          continue;
        } catch (fbErr) {
          failedSteps.push({ stepId: fb.id, reason: fbErr?.message ?? String(fbErr) });
        }
      }

      return {
        ok: false,
        status: PLAN_STATUS.FAILED,
        pausedAtStep: step.id,
        governance,
        completedSteps: [...completed.keys()],
        failedSteps,
        recoveredSteps,
        trace
      };
    }
  }

  return {
    ok: true,
    status: recoveredSteps.length > 0 ? PLAN_STATUS.RECOVERED : PLAN_STATUS.COMPLETED,
    governance,
    completedSteps: [...completed.keys()],
    results: Object.fromEntries(completed.entries()),
    failedSteps,
    recoveredSteps,
    trace
  };
}
