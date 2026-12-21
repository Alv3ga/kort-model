import { analyzeFounderBridge, formatBlockersReport } from "../founder-bridge.mjs";

/**
 * Informes e hipótesis en lenguaje natural para Founder e implementadores.
 * Reutiliza el puente Founder en solo lectura. No publica saldos reales de CCU.
 */

function severityLine(gaps) {
  const counts = gaps?.bySeverity ?? { P0: 0, P1: 0, P2: 0, P3: 0 };
  return `Carencias: ${gaps?.gapCount ?? 0} (P0=${counts.P0}, P1=${counts.P1}, P2=${counts.P2}, P3=${counts.P3}).`;
}

function experimentLines(plan) {
  return (plan.experiments ?? []).map(
    (exp) =>
      `${exp.rank}. [${exp.priority}] ${exp.title} · agente=${exp.assignedAgent ?? "sin asignar"} · cómputo=${exp.compute?.accelerator ?? "LOCAL_CPU"} · ${exp.compute?.estimatedCcu ?? 0} CCU`
  );
}

function hypothesisLines(plan, results = []) {
  const fromPlan = (plan.experiments ?? []).map(
    (exp) => `Hipótesis ${exp.id}: ${exp.hypothesis} Métrica: ${exp.expectedGainMetric}.`
  );
  const fromResults = (Array.isArray(results) ? results : []).map((item) => {
    const verdict = item.passed === true ? "compatible" : item.passed === false ? "refutada o incompleta" : "pendiente";
    return `Resultado ${item.experimentId ?? item.id}: ${verdict}. ${item.note ?? ""}`.trim();
  });
  return [...fromPlan, ...fromResults];
}

export function buildNaturalLanguageReport({
  plan,
  gaps = null,
  isolation = null,
  results = [],
  founderStatus = null
} = {}) {
  if (!plan || plan.schema !== "kort-master-life-lab-plan-v1") {
    throw new Error("El informe NL requiere un plan LL03 válido (fail-closed)");
  }

  const coverage = gaps ?? plan.coverage;
  const isolationOk = isolation?.passed === true || plan.isolationVerified === true;
  const estimatedCcu = plan.budget?.estimatedCcu ?? 0;
  const founderAnalysis = founderStatus ? analyzeFounderBridge(founderStatus) : null;

  const paragraphs = [
    "Informe de Kort Master · Misión LL03 · Piloto Life Lab (datos 100 % sintéticos, 0 PII).",
    `Plan ejecutable: ${plan.householdCount} hogares sintéticos durante ${plan.days} días simulados.`,
    "Kort Master planifica, prioriza y supervisa. Kort Runtime es el sistema bajo evaluación y opera aislado, sin oráculo, expected, rúbricas ni respuestas de referencia.",
    isolationOk
      ? "Aislamiento hermético: verificado. Cualquier intento del Runtime de leer expected se bloquea fail-closed."
      : "Aislamiento hermético: pendiente o fallido. El piloto no debe continuar hasta restaurar la barrera.",
    severityLine(coverage),
    coverage?.complete
      ? "La cobertura mínima del piloto 20×30 está completa en el manifiesto sintético."
      : "Quedan carencias de cobertura; los experimentos siguientes se priorizan para cerrarlas.",
    `Presupuesto compartido: política min(250 CCU, 70 % del saldo inicial verificado); piloto ≤ 10 CCU; etapa 1 ≤ 60 CCU. Consumo estimado de este plan: ${estimatedCcu} CCU. CPU primero; GPU solo con justificación. No se publica el saldo real de la cuenta.`,
    plan.budget?.withinPilotCap && plan.budget?.withinStage1Cap
      ? "El plan declara cumplimiento de los topes CCU del piloto y de la etapa 1."
      : "El plan no cumple los topes CCU y queda bloqueado.",
    `Modelo de planificación: ${plan.modelRoute?.model ?? "determinista"} (${plan.modelRoute?.strategy ?? "n/a"}).`,
    plan.financialPrudence?.handledDeterministically
      ? "Prudencia financiera: los cálculos fiscales no se inventan en el modelo; se derivan a motor determinista cuando faltan datos."
      : "Prudencia financiera: revisión híbrida aplicada.",
    "Experimentos priorizados:",
    ...experimentLines(plan),
    "Hipótesis:",
    ...hypothesisLines(plan, results),
    "Este informe no declara el piloto 20×30 como ejecutado en producto real; describe el plan, las carencias y las hipótesis verificables.",
    "Founder conserva la supervisión independiente. Kort Master no autoriza merges, despliegues ni gasto adicional."
  ];

  if (founderAnalysis) {
    paragraphs.push(formatBlockersReport(founderAnalysis.blockers));
  }

  const text = paragraphs.join("\n");
  return {
    schema: "kort-master-nl-report-v1",
    language: "es",
    synthetic: true,
    pii: false,
    publishesAccountBalance: false,
    text,
    hypothesisCount: (plan.experiments ?? []).length,
    isolationPassed: isolationOk
  };
}

export function summarizeHypotheses(plan, results = []) {
  return {
    schema: "kort-master-hypotheses-v1",
    items: (plan?.experiments ?? []).map((exp) => {
      const result = (results ?? []).find((r) => (r.experimentId ?? r.id) === exp.id) ?? null;
      return {
        experimentId: exp.id,
        hypothesis: exp.hypothesis,
        metric: exp.expectedGainMetric,
        status: result ? (result.passed ? "supported" : "challenged") : "planned"
      };
    })
  };
}
