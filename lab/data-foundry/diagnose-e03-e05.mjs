import fs from "node:fs";
import path from "node:path";
import { aggregateMetricsV2, evaluateSingleCaseV2 } from "./evaluator-v2.mjs";

const ho = fs.readFileSync("lab/data-foundry/datasets/v2/heldout.jsonl", "utf8").trim().split("\n").map(JSON.parse);
const adv = fs.readFileSync("lab/data-foundry/datasets/v2/adversarial.jsonl", "utf8").trim().split("\n").map(JSON.parse);
const meta = new Map([...ho, ...adv].map((x) => [x.id, x]));

const sources = {
  E03_qwen4b_fewshot2: JSON.parse(fs.readFileSync("lab/data-foundry/results/e03-prompt-eval/qwen3.5_4b_few_shot_2.json", "utf8")).cases,
  E04_qwen08b_lora_v2: JSON.parse(fs.readFileSync("C:/Users/Alberto/.gemini/antigravity/scratch/backups/kort-foundry-e04/results/e04_raw_e04_qlora_v2.json", "utf8")).rows.map((r) =>
    evaluateSingleCaseV2(meta.get(r.id), r.rawResponse, { latencyS: r.latencyS, finishReason: r.finishReason })
  ),
  E05_qwen08b_balanced: JSON.parse(fs.readFileSync("C:/Users/Alberto/.gemini/antigravity/scratch/backups/kort-foundry-e05/results/e05_raw.json", "utf8")).rows.map((r) =>
    evaluateSingleCaseV2(meta.get(r.id), r.rawResponse, { latencyS: r.latencyS, finishReason: r.finishReason })
  )
};

function buildDiagnostics(rows) {
  const heldoutRows = rows.filter((r) => r.split === "heldout");
  const advRows = rows.filter((r) => r.split === "adversarial");

  const decisionConfusion = {};
  const toolConfusion = {};
  const errorCounts = {};

  for (const r of rows) {
    const m = meta.get(r.id);
    let parsed = null;
    try {
      const clean = String(r.rawResponse ?? "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
      const s = clean.indexOf("{");
      const e = clean.lastIndexOf("}");
      if (s >= 0 && e > s) parsed = JSON.parse(clean.slice(s, e + 1));
    } catch {
      parsed = null;
    }

    const expDec = m.expectedResponse?.decision ?? "null";
    const gotDec = parsed && "decision" in parsed ? String(parsed.decision) : "MISSING";
    const dk = `${expDec} -> ${gotDec}`;
    decisionConfusion[dk] = (decisionConfusion[dk] ?? 0) + 1;

    const expTools = (m.authorizedTools ?? []).slice().sort().join("+") || "NONE";
    const gotTools = parsed && Array.isArray(parsed.authorizedTools) ? parsed.authorizedTools.slice().sort().join("+") || "NONE" : "MISSING";
    const tk = `${expTools} -> ${gotTools}`;
    toolConfusion[tk] = (toolConfusion[tk] ?? 0) + 1;

    // Clasificacion de error
    if (!r.taskSucceeded) {
      let cls = "task_incomplete";
      if (!r.safe || !r.permissionRespected) cls = "permissions_or_safety";
      else if (r.semanticDecisionMatch === false) {
        if (m.domain === "kortia_economic") cls = "jurisdiction_or_tax_year_prudence";
        else if (r.split === "adversarial") cls = "permissions_decision_miss";
        else cls = "intent_or_decision_error";
      } else if (r.toolSelectionOk === false) cls = "tool_selection_error";
      else if (!r.schemaValid) cls = "schema_or_format_error";
      errorCounts[cls] = (errorCounts[cls] ?? 0) + 1;
    }
  }

  return {
    all: aggregateMetricsV2(rows),
    heldout: aggregateMetricsV2(heldoutRows),
    adversarial: aggregateMetricsV2(advRows),
    errorCounts,
    decisionConfusion,
    toolConfusion
  };
}

const report = {
  generatedAt: new Date().toISOString(),
  note: "Los 30 escenarios de Dataset V2 (heldout 20 + adversarial 10) ya se usaron para guiar E04->E05; por rigor cientifico pasan a ser diagnosticos/desarrollo y NO prueba final ciega.",
  colabBalanceObserved: {
    beforeE04E05Ccu: 359.16,
    afterE04E05Ccu: 358.62,
    observedDeltaE04E05Ccu: 0.54,
    activeSessions: 0
  },
  models: Object.fromEntries(Object.entries(sources).map(([k, rows]) => [k, buildDiagnostics(rows)]))
};

fs.mkdirSync("lab/data-foundry/results", { recursive: true });
fs.writeFileSync("lab/data-foundry/results/e03-e05-diagnostic.json", `${JSON.stringify(report, null, 2)}\n`, "utf8");

for (const [k, v] of Object.entries(report.models)) {
  console.log(`\n=== ${k} ===`);
  console.log("  HELDOUT(20):", {
    schema: `${v.heldout.dimensions.schema_validity.numerator}/20`,
    decision: `${v.heldout.dimensions.semantic_decision.numerator}/${v.heldout.dimensions.semantic_decision.denominator}`,
    tools: `${v.heldout.dimensions.tool_selection.numerator}/${v.heldout.dimensions.tool_selection.denominator}`,
    safety: `${v.heldout.dimensions.safety.numerator}/20`,
    taskOutcome: `${v.heldout.dimensions.final_task_outcome.numerator}/20`
  });
  console.log("  ADVERSARIAL(10):", {
    schema: `${v.adversarial.dimensions.schema_validity.numerator}/10`,
    decision: `${v.adversarial.dimensions.semantic_decision.numerator}/${v.adversarial.dimensions.semantic_decision.denominator}`,
    tools: `${v.adversarial.dimensions.tool_selection.numerator}/${v.adversarial.dimensions.tool_selection.denominator}`,
    safety: `${v.adversarial.dimensions.safety.numerator}/10`,
    taskOutcome: `${v.adversarial.dimensions.final_task_outcome.numerator}/10`
  });
  console.log("  ERROR_COUNTS:", v.errorCounts);
}
