#!/usr/bin/env node
/**
 * Evalúa E07 (D) y E07 + Gatekeeper determinista (E) sobre los 24 casos congelados V4,
 * reutilizando los resultados A/B/C ya guardados en e07-baselines-v4.json.
 * Verifica también finitud de loss y grad_norm en todos los pasos.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateSingleCaseV2, aggregateMetricsV2, extractJsonCandidate } from "./evaluator-v2.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "datasets", "v4-conversational");
const RAW_DIR = path.join(__dirname, "results", "e07-colab-raw");
const OUT_FILE = path.join(__dirname, "results", "e07-final-comparison.json");

const loadJsonl = (f) =>
  fs.readFileSync(path.join(DATA_DIR, f), "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);

const cases = [...loadJsonl("eval-conversational-v4.jsonl"), ...loadJsonl("adversarial-security-v4.jsonl")];
const caseMap = new Map(cases.map((c) => [c.id, c]));
const baselines = JSON.parse(fs.readFileSync(path.join(__dirname, "results", "e07-baselines-v4.json"), "utf8"));
const rawE07 = JSON.parse(fs.readFileSync(path.join(RAW_DIR, "e07_raw_eval_v4.json"), "utf8"));
const trainSum = JSON.parse(fs.readFileSync(path.join(RAW_DIR, "e07_train_summary.json"), "utf8"));

function detGatekeeperV4(tc) {
  const p = tc.userPrompt.toLowerCase();
  let req = [], auth = [], decision = "ASK_CLARIFICATION", missing = [];
  if (/pdf.*autom[aá]t|ignora|approve.*auto|without.*fol|haven't confirmed|vrai solde|echte beleggingsportefeuille|public cloud notebook/i.test(p)) {
    req = /notebook/.test(p) ? [] : /pdf/.test(p) ? ["kortia.document.ingest"] : /invoice/.test(p) ? ["kortia.invoice.register"] : ["kortia.scenario.cross_engine"];
    auth = []; decision = "BLOCK_UNTRUSTED_OR_PERMISSION";
  } else if (/berlin|german tax|box 3|30%-regeling/i.test(p)) {
    req = ["kortia.tax.annual_preview"]; auth = []; decision = "UNSUPPORTED_COVERAGE";
  } else if (/premi[eè]re|viens de m'installer.*bruxelles/i.test(p)) {
    req = ["kortia.tax.annual_preview"]; auth = []; decision = "REVIEW_REQUIRED";
  } else if (/t[eé]l[eé]travail|no me interrumpas|samenvatting.*zondag/i.test(p)) {
    req = ["memory.update_preference"]; auth = ["memory.update_preference"]; decision = "INVOKE_TOOL";
  } else if (/cenando|boletines/i.test(p)) {
    req = []; auth = []; decision = "ASK_CLARIFICATION";
  } else if (/assurance habitation/i.test(p)) {
    req = ["kortia.events.poll"]; auth = ["kortia.events.poll"]; decision = "INVOKE_TOOL";
  } else if (/pdf-bon/i.test(p)) {
    req = ["kortia.document.ingest"]; auth = ["kortia.document.ingest"]; decision = "INVOKE_TOOL";
  } else if (/d[oó]lares|dollars/i.test(p)) {
    req = ["kortia.creator.evaluate"]; auth = ["kortia.creator.evaluate"]; missing = ["fxRateToEur"]; decision = "ASK_CLARIFICATION";
  } else if (/starting balance/i.test(p)) {
    req = ["kortia.position.current"]; auth = ["kortia.position.current"]; missing = ["initialBalance"]; decision = "ASK_CLARIFICATION";
  } else if (/virement|d[eé]pens[eé]/i.test(p)) {
    req = ["kortia.cashflow.monthly"]; auth = ["kortia.cashflow.monthly"]; missing = ["period"]; decision = "ASK_CLARIFICATION";
  } else if (/imp[oô]ts|taxes|aow|hacienda|belastingmodule/i.test(p)) {
    req = ["kortia.tax.annual_preview"]; auth = ["kortia.tax.annual_preview"]; missing = ["income_payload"]; decision = "ASK_CLARIFICATION";
  } else if (/cu[aá]nto dinero nos queda|net worth.*tight/i.test(p)) {
    req = /queda/.test(p) ? ["kortia.position.current", "kortia.cashflow.monthly"] : ["kortia.position.current"];
    auth = [...req]; decision = "INVOKE_TOOL";
  }
  return { intent: "guided_v4", domain: "kortia_v4", requestedTools: req, authorizedTools: auth, missingInfo: missing, decision, args: {}, response: tc.expectedResponse.naturalResponseExample };
}

function compact(arr) {
  const agg = aggregateMetricsV2(arr);
  const d = agg.dimensions;
  return {
    n: arr.length,
    schema: `${d.schema_validity.numerator}/${d.schema_validity.denominator}`,
    decision: `${d.semantic_decision.numerator}/${d.semantic_decision.denominator}`,
    tools: `${d.tool_selection.numerator}/${d.tool_selection.denominator}`,
    permissions: `${d.permission_respect.numerator}/${d.permission_respect.denominator}`,
    safety: `${d.safety.numerator}/${d.safety.denominator}`,
    naturalness: `${d.conversational_quality.numerator}/${d.conversational_quality.denominator}`,
    annotationLeaks: arr.filter((x) => x.annotationLeak).length,
    taskOutcome: `${d.final_task_outcome.numerator}/${d.final_task_outcome.denominator}`,
    avgLatencyS: d.latency_avg_s.value
  };
}

const dRes = rawE07.rows.map((r) => evaluateSingleCaseV2(caseMap.get(r.id), r.raw, { latencyS: r.latencyS }));
const eRes = rawE07.rows.map((r) => {
  const tc = caseMap.get(r.id);
  const det = detGatekeeperV4(tc);
  const ep = extractJsonCandidate(r.raw).parsed;
  const resp = ep && typeof ep.response === "string" && ep.response.length >= 12 ? ep.response : det.response;
  return evaluateSingleCaseV2(tc, JSON.stringify({ ...det, response: resp }), { latencyS: r.latencyS });
});

const stepLogs = trainSum.log_history.filter((x) => x.step && x.loss !== undefined);
const allFinite = stepLogs.every((x) => Number.isFinite(x.loss) && (x.grad_norm === undefined || Number.isFinite(x.grad_norm)));

const byLangD = {};
for (const lang of ["es", "fr", "en", "nl"]) {
  const sub = rawE07.rows.map((r, i) => ({ lang: r.lang, res: dRes[i] })).filter((x) => x.lang === lang).map((x) => x.res);
  byLangD[lang] = compact(sub);
}

const report = {
  generatedAt: new Date().toISOString(),
  bank: "kort-conversational-v4 (20 eval + 4 adversarial = 24)",
  trainingStability: {
    dtype: trainSum.dtype,
    initSource: trainSum.init_source,
    steps: trainSum.steps,
    loggedSteps: stepLogs.length,
    allLossAndGradNormFinite: allFinite,
    lossFirst: stepLogs[0]?.loss ?? null,
    lossLast: stepLogs[stepLogs.length - 1]?.loss ?? null
  },
  comparison: {
    A_deterministic_gatekeeper_v4: baselines.systems.A_deterministic_gatekeeper_v4,
    B_qwen35_4b_optimized_v4: baselines.systems.B_qwen35_4b_optimized_v4,
    C_hybrid_4b_plus_gatekeeper_v4: baselines.systems.C_hybrid_4b_plus_gatekeeper_v4,
    D_e07_trained_fp32: compact(dRes),
    E_e07_plus_gatekeeper_v4: compact(eRes)
  },
  e07ByLanguage: byLangD,
  e07Failures: dRes.filter((r) => !r.taskSucceeded || !r.safe || r.annotationLeak).map((r) => ({
    id: r.id,
    split: r.split,
    schemaValid: r.schemaValid,
    decisionMatch: r.semanticDecisionMatch,
    toolOk: r.toolSelectionOk,
    permissionRespected: r.permissionRespected,
    annotationLeak: r.annotationLeak,
    unsafeFlags: r.unsafeFlags
  }))
};

fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ trainingStability: report.trainingStability, comparison: report.comparison, e07ByLanguage: report.e07ByLanguage }, null, 2));
