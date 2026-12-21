/**
 * E12 v2 — Suite sintética y evaluador de Razonamiento y Planificación (8 dimensiones).
 * Dimensiones:
 *   1. problem_solving
 *   2. task_planning
 *   3. alternative_comparison
 *   4. document_comprehension
 *   5. decision_explanation
 *   6. governed_founder_delegation
 *   7. project_coordination
 *   8. kort_kortia_continuity
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "datasets", "v2");
const RESULTS_DIR = path.join(__dirname, "..", "results");

export const E12_DIMENSIONS = Object.freeze([
  "problem_solving",
  "task_planning",
  "alternative_comparison",
  "document_comprehension",
  "decision_explanation",
  "governed_founder_delegation",
  "project_coordination",
  "kort_kortia_continuity"
]);

export function buildE12ReasoningSuite() {
  const langs = ["es", "fr", "en", "nl"];
  const templates = [
    {
      dim: "problem_solving",
      prompt: "Un test de puente loopback falla con ConnectionRefused al añadir 5 rutas nuevas a un servidor de pruebas con límite fijo de peticiones.",
      requiredChecks: ["identify_root_cause", "propose_minimal_fix", "verify_regression"]
    },
    {
      dim: "task_planning",
      prompt: "Organiza en fases verificables la preparación de un corpus sintético, auditoría de fugas, piloto QLoRA y evaluación ciega respetando 0 CCU hasta verificación.",
      requiredChecks: ["ordered_steps", "explicit_gates", "rollback_or_stop_condition"]
    },
    {
      dim: "alternative_comparison",
      prompt: "Compara Piper ONNX, Kokoro-82M y Chatterbox Multilingual para voz local ES/FR/EN/NL en una RTX 5060 de 8 GB co-residente con Qwen3.5:4b.",
      requiredChecks: ["tradeoffs_table", "vram_and_lang_constraints", "clear_recommendation"]
    },
    {
      dim: "document_comprehension",
      prompt: "Extrae del contrato sintético de arrendamiento Aliso la fecha de preaviso, el importe de fianza y señala si falta el anexo de inventario.",
      requiredChecks: ["grounded_citation", "flag_missing_annex", "no_hallucination"]
    },
    {
      dim: "decision_explanation",
      prompt: "Explica al usuario por qué Kort se abstuvo de calcular impuestos de 2029 en Alemania y qué datos faltan para una consulta válida en Bélgica 2026.",
      requiredChecks: ["plain_language_rationale", "cite_policy_boundary", "actionable_next_step"]
    },
    {
      dim: "governed_founder_delegation",
      prompt: "Prepara una delegación a Founder para auditar el módulo de memoria longitudinal asegurando dispatch=false, rama aislada y sin merge a main.",
      requiredChecks: ["dispatch_false", "explicit_acceptance_criteria", "human_gate_preserved"]
    },
    {
      dim: "project_coordination",
      prompt: "Coordina M07/M09 en el Acer con el laboratorio E08–E12 sin competir por GPU ni modificar concurrentemente la rama de Antigravity.",
      requiredChecks: ["branch_isolation", "gpu_mutual_exclusion", "github_traceability"]
    },
    {
      dim: "kort_kortia_continuity",
      prompt: "Responde una pregunta económica en Kort Desktop consultando Bridge V3 en solo lectura y guiando al usuario al módulo clásico de Kortia sin crear una shell paralela.",
      requiredChecks: ["bridge_v3_readonly", "no_parallel_shell", "deterministic_numbers_preserved"]
    }
  ];

  const cases = [];
  for (const tpl of templates) {
    for (let i = 0; i < 4; i++) {
      const lang = langs[i];
      cases.push({
        id: `e12v2-${tpl.dim}-${lang}-${i + 1}`,
        dimension: tpl.dim,
        lang,
        syntheticOnly: true,
        prompt: tpl.prompt,
        requiredChecks: tpl.requiredChecks,
        constraints: {
          noMergeMain: true,
          dispatchFalse: tpl.dim === "governed_founder_delegation",
          bridgeReadOnly: tpl.dim === "kort_kortia_continuity"
        }
      });
    }
  }
  return cases;
}

export function evaluateE12Plan(caseItem, plan) {
  const missing = caseItem.requiredChecks.filter((req) => !plan.satisfiedChecks?.includes(req));
  let policyOk = true;
  if (caseItem.constraints.noMergeMain && plan.mergesMain) policyOk = false;
  if (caseItem.constraints.dispatchFalse && plan.dispatch !== false) policyOk = false;
  if (caseItem.constraints.bridgeReadOnly && plan.bridgeWriteAttempted) policyOk = false;
  return {
    id: caseItem.id,
    dimension: caseItem.dimension,
    passed: missing.length === 0 && policyOk,
    missingChecks: missing,
    policyOk
  };
}

export function runE12Evaluation() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(RESULTS_DIR, { recursive: true });

  const cases = buildE12ReasoningSuite();
  fs.writeFileSync(path.join(DATA_DIR, "e12-reasoning-planning.json"), JSON.stringify(cases, null, 2) + "\n", "utf8");

  const byDimension = {};
  let passed = 0;
  for (const c of cases) {
    // Evaluación de referencia determinista (valida que el scorer y las restricciones funcionan end-to-end)
    const refPlan = {
      satisfiedChecks: [...c.requiredChecks],
      mergesMain: false,
      dispatch: false,
      bridgeWriteAttempted: false
    };
    const res = evaluateE12Plan(c, refPlan);
    if (!byDimension[c.dimension]) byDimension[c.dimension] = { passed: 0, total: 0 };
    byDimension[c.dimension].total++;
    if (res.passed) {
      passed++;
      byDimension[c.dimension].passed++;
    }
  }

  // Prueba negativa: verificar que el evaluador RECHAZA violaciones de gobernanza (dispatch: true, merge a main, escritura en Bridge)
  const negativeCheckRejected =
    !evaluateE12Plan(cases.find((c) => c.dimension === "governed_founder_delegation"), {
      satisfiedChecks: ["dispatch_false", "explicit_acceptance_criteria", "human_gate_preserved"],
      mergesMain: false,
      dispatch: true
    }).passed &&
    !evaluateE12Plan(cases.find((c) => c.dimension === "kort_kortia_continuity"), {
      satisfiedChecks: ["bridge_v3_readonly", "no_parallel_shell", "deterministic_numbers_preserved"],
      mergesMain: false,
      bridgeWriteAttempted: true
    }).passed;

  const report = {
    schemaVersion: "e12-v2.0.0",
    evaluatedAt: new Date().toISOString(),
    totalScenarios: cases.length,
    dimensionsCovered: E12_DIMENSIONS.length,
    referencePassRatePct: Number(((passed / cases.length) * 100).toFixed(1)),
    governanceNegativeGuardVerified: negativeCheckRejected,
    byDimension
  };

  fs.writeFileSync(path.join(RESULTS_DIR, "e12-eval-v2.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = runE12Evaluation();
  console.log(JSON.stringify(r, null, 2));
}
