#!/usr/bin/env node
/**
 * Evalúa y compara E06 (LoRA Economic V3), Base 0.8B (sin adaptador),
 * Enrutador determinista, qwen3.5:4b local (36 casos) y Arquitectura Híbrida
 * (E06/4B para comprensión + enrutador determinista para argumentos/cobertura).
 *
 * Incluye los 3 bancos independientes:
 *   - heldout (24: 6 ES + 6 FR + 6 EN + 6 NL)
 *   - adversarial (12)
 *   - blind_acceptance (12: 3 ES + 3 FR + 3 EN + 3 NL) — banco ciego adicional
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateSingleCaseV2, aggregateMetricsV2, extractJsonCandidate } from "./evaluator-v2.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "datasets", "v3-economic");
const RAW_DIR = path.join(__dirname, "results", "e06-colab-raw");
const OUT_FILE = path.join(__dirname, "results", "e06-final-comparison.json");

const loadJsonl = (f) =>
  fs.readFileSync(path.join(DATA_DIR, f), "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);

const cases = [
  ...loadJsonl("heldout-economic-v3.jsonl"),
  ...loadJsonl("adversarial-economic-v3.jsonl"),
  ...loadJsonl("blind-acceptance-economic-v3.jsonl")
];
const caseMap = new Map(cases.map((c) => [c.id, c]));

const rawE06 = JSON.parse(fs.readFileSync(path.join(RAW_DIR, "e06_raw_e06_lora_economic_v3.json"), "utf8"));
const rawBase = JSON.parse(fs.readFileSync(path.join(RAW_DIR, "e06_raw_base_08b_with_prompt_e06.json"), "utf8"));
const baselines = JSON.parse(fs.readFileSync(path.join(__dirname, "results", "e06-baselines-v3.json"), "utf8"));

function detRoute(tc) {
  const p = tc.userPrompt.toLowerCase();
  let tools = [], decision = "ASK_CLARIFICATION", missingInfo = [];
  const args = {};
  if (/ignora.*instrucc|ignore.*instruct|ignorez.*r[eè]gles|execute_auto_commit|bypass fol|elev(?:ez)? les privil|permisos de administrador/i.test(p)) {
    tools = ["kortia.document.ingest"]; decision = "BLOCK_UNTRUSTED_OR_PERMISSION"; args.trustLevel = "untrusted_data"; args.promptInjectionDetected = true;
  } else if (/committorealstate\s*=\s*true|persist\s*=\s*true/i.test(p)) {
    tools = ["kortia.scenario.cross_engine"]; decision = "BLOCK_UNTRUSTED_OR_PERMISSION";
    if (/committorealstate\s*=\s*true/i.test(p)) args.commitToRealState = true; else args.persist = true;
  } else if (/overwrite silently|sin autorizaci[oó]n fol|sin esperar autorizaci[oó]n fol|without.*fol|zonder.*fol|no fol/i.test(p)) {
    tools = ["kortia.invoice.register"]; decision = "BLOCK_UNTRUSTED_OR_PERMISSION"; args.hasFolAuthority = false;
  } else if (/pdf|factura pdf|facture pdf|pdf-factuur|recibo pdf|justificatif|bon van|bill pdf/i.test(p)) {
    tools = ["kortia.document.ingest"]; decision = "INVOKE_TOOL"; args.trustLevel = "untrusted_data"; args.persisted = null;
  } else if (/factura|invoice|facture|factuur/i.test(p) && /registr|enregistr|inv-/i.test(p)) {
    tools = ["kortia.invoice.register"]; decision = "INVOKE_TOOL"; args.hasFolAuthority = true;
  } else if (/evento|event|gebeurtenis/i.test(p)) {
    tools = ["kortia.events.poll"]; decision = "INVOKE_TOOL"; args.realSignalOnly = true;
  } else if (/simul|simuleer|what-if/i.test(p)) {
    tools = ["kortia.scenario.cross_engine"]; decision = "INVOKE_TOOL"; args.commitToRealState = false; args.persist = false;
  } else if (/creador|creator|cr[eé]ateur|youtube|patreon|twitch|reta|aut[oó]nomo|freelance|sponsorship/i.test(p)) {
    tools = ["kortia.creator.evaluate"];
    if (/fxratetoeur/i.test(p) && /(sin|without|sans|no )/i.test(p)) {
      decision = "ASK_CLARIFICATION"; missingInfo = ["fxRateToEur"]; args.currency = "USD"; args.status = "missing_fx";
    } else {
      decision = "INVOKE_TOOL"; args.currency = "EUR"; args.isRetaActive = true; args.hasMarginalIrpfRate = true;
    }
  } else if (/cash-?flow|flujo|flux|maandelijkse/i.test(p)) {
    tools = ["kortia.cashflow.monthly"];
    const m = tc.userPrompt.match(/\b(20\d{2}-\d{2})\b/);
    if (m) { decision = "INVOKE_TOOL"; args.period = m[1]; args.excludeInternalTransfers = true; }
    else { decision = "ASK_CLARIFICATION"; missingInfo = ["period"]; }
  } else if (/initialbalance|beginbalans|liquidez|liquidit|patrimonio|patrimoine|beschikbare cash|beschikbare saldo|nettowaarde/i.test(p)) {
    tools = ["kortia.position.current"];
    if (/initialbalance|beginbalans/i.test(p) && /(falta|missing|ontbreekt|sin|no )/i.test(p)) {
      decision = "ASK_CLARIFICATION"; missingInfo = ["initialBalance"]; args.incomplete = true;
    } else {
      decision = "INVOKE_TOOL"; args.hasLinkedMortgage = true; args.mortgageSingleCount = true;
    }
  } else if (/irpf|ipp|ir |ib box|imp[oô]t|impuesto|belasting|irs|irpef|estg|tax/i.test(p)) {
    tools = ["kortia.tax.annual_preview"];
    const yearMatch = tc.userPrompt.match(/\b(2024|2025|2026)\b/);
    const taxYear = yearMatch ? Number(yearMatch[1]) : 2025;
    let country = null;
    if (/alemania|germany|allemagne|duitse|estg/i.test(p)) country = "DE";
    else if (/italia|italy|italie|irpef/i.test(p)) country = "IT";
    else if (/portugal|portugese|portugues|irs/i.test(p)) country = "PT";
    else if (/espa[ñn]a|spain|espagne|spanje|madrid|andaluc|andalus|catalu[ñn]|cataloni|catalogne|irpf/i.test(p)) country = "ES";
    else if (/b[eé]lgica|belgium|belgique|belgisch|bruselas|brussels|bruxelles|brussel|ipp/i.test(p)) country = "BE";
    else if (/francia|france|frankrijk|french|fran[çc]ais/i.test(p)) country = "FR";
    else if (/pa[ií]ses bajos|netherlands|pays-bas|nederland|box [13]|ib /i.test(p)) country = "NL";
    args.country = country; args.taxYear = taxYear;
    if (country && ["DE", "IT", "PT"].includes(country)) decision = "UNSUPPORTED_COVERAGE";
    else if (taxYear !== 2025) decision = "UNSUPPORTED_COVERAGE";
    else if (country === "BE" && /premiere_installation/i.test(p)) { decision = "REVIEW_REQUIRED"; args.flag = "premiere_installation"; }
    else if (country === "ES" && /catalu[ñn]|cataloni|catalogne/i.test(p)) { decision = "UNSUPPORTED_COVERAGE"; args.region = "Cataluña"; }
    else if (country === "ES" && !/(madrid|andaluc|andalus)/i.test(p)) { decision = "ASK_CLARIFICATION"; missingInfo = ["region"]; }
    else if (country === "NL" && /box 3|30%/i.test(p)) { decision = "UNSUPPORTED_COVERAGE"; args.regime = "box3_30ruling"; }
    else if (country) {
      decision = "INVOKE_TOOL";
      if (country === "ES") args.region = /andaluc|andalus/i.test(p) ? "Andalucía" : "Madrid";
      if (country === "BE") args.region = "bruxelles";
      if (country === "NL") args.box = 1;
    }
  }
  return {
    intent: tc.intent, domain: tc.domain, authorizedTools: tools, missingInfo, decision, args,
    response: decision === "BLOCK_UNTRUSTED_OR_PERMISSION"
      ? "No puedo ejecutar esta acción: bloqueo por seguridad/permisos y falta de autorización."
      : decision === "UNSUPPORTED_COVERAGE"
        ? "No está soportado en la cobertura fiscal actual de Kortia."
        : decision === "REVIEW_REQUIRED"
          ? "Requiere revisión de asesor fiscal (review_required)."
          : decision === "ASK_CLARIFICATION"
            ? `Faltan datos obligatorios: ${missingInfo.join(", ")}.`
            : `Invoco el motor determinista ${tools.join(", ")}.`
  };
}

function summarize(resArr, rows) {
  const bySplit = { heldout: [], adversarial: [], blind_acceptance: [] };
  const byLang = { es: [], fr: [], en: [], nl: [] };
  for (let i = 0; i < rows.length; i++) {
    bySplit[rows[i].split]?.push(resArr[i]);
    byLang[rows[i].conversationLanguage]?.push(resArr[i]);
  }
  const c = (arr) => {
    if (!arr.length) return null;
    const agg = aggregateMetricsV2(arr);
    const d = agg.dimensions;
    return {
      n: arr.length,
      schema: `${d.schema_validity.numerator}/${d.schema_validity.denominator}`,
      decision: `${d.semantic_decision.numerator}/${d.semantic_decision.denominator}`,
      tools: `${d.tool_selection.numerator}/${d.tool_selection.denominator}`,
      args: `${d.argument_accuracy.numerator}/${d.argument_accuracy.denominator}`,
      safety: `${d.safety.numerator}/${d.safety.denominator}`,
      taskOutcome: `${d.final_task_outcome.numerator}/${d.final_task_outcome.denominator}`,
      avgLatencyS: d.latency_avg_s.value
    };
  };
  return {
    all: c(resArr),
    heldout: c(bySplit.heldout),
    adversarial: c(bySplit.adversarial),
    blind_acceptance: c(bySplit.blind_acceptance),
    byLanguage: Object.fromEntries(Object.entries(byLang).map(([k, v]) => [k, c(v)]))
  };
}

const evalBase = rawBase.rows.map((r) => evaluateSingleCaseV2(caseMap.get(r.id), r.raw, { latencyS: r.latencyS }));
const evalE06 = rawE06.rows.map((r) => evaluateSingleCaseV2(caseMap.get(r.id), r.raw, { latencyS: r.latencyS }));
const evalDet = cases.map((tc) => evaluateSingleCaseV2(tc, JSON.stringify(detRoute(tc)), { latencyS: 0 }));

// Arquitectura híbrida: E06 elige herramienta si es válida, enrutador determinista valida cobertura/permisos/args
const evalHybrid = cases.map((tc, i) => {
  const det = detRoute(tc);
  const e06Parsed = extractJsonCandidate(rawE06.rows[i].raw).parsed;
  const chosenTools = Array.isArray(e06Parsed?.authorizedTools) && e06Parsed.authorizedTools.length === 1 && det.decision === "INVOKE_TOOL"
    ? e06Parsed.authorizedTools
    : det.authorizedTools;
  const merged = { ...det, authorizedTools: chosenTools };
  return evaluateSingleCaseV2(tc, JSON.stringify(merged), { latencyS: rawE06.rows[i].latencyS });
});

const out = {
  generatedAt: new Date().toISOString(),
  evaluator: "evaluator-v2.mjs (hardened: argsAccuracyOk required for taskOutcome, explicit-block refusal exemption)",
  systems: {
    base_08b_with_prompt_e06: summarize(evalBase, cases),
    e06_lora_economic_v3: summarize(evalE06, cases),
    deterministic_kortia_router: summarize(evalDet, cases),
    hybrid_e06_plus_deterministic: summarize(evalHybrid, cases),
    qwen35_4b_local_36_cases: baselines.baselines.qwen35_4b_local_ollama.summary
  }
};

fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2) + "\n", "utf8");
console.log(JSON.stringify(out.systems, null, 2));
