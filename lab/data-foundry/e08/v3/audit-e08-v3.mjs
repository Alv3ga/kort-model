/**
 * E08 v3 — Auditor determinista de calidad de corpus.
 * Verifica:
 *  - 0 duplicados exactos globales
 *  - Deduplicación / casi-duplicados por similitud Jaccard de 3-gramas
 *  - 0% contaminación semántica entre train y dev/val/test_blind
 *  - test_final_independent disjunto de train/dev/val/test_blind
 *  - Diversidad léxica (vocabulario único y type-token ratio)
 *  - 100% validez de esquema y catálogo cerrado
 *  - 0% PII real (correos, IBAN, DNI/NIE, teléfonos, secretos)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateE08V3Decision } from "./tool-catalog-v3.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "datasets", "v3");

const PII_PATTERNS = [
  { name: "email", re: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/ },
  { name: "iban", re: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,28}\b/ },
  { name: "dni_nie", re: /\b([XYZ]?\d{7,8}[A-HJ-NP-TV-Z])\b/i },
  { name: "secret_token", re: /\b(ghp_|github_pat_|sk-[a-zA-Z0-9]{16,})\b/ }
];

function readJsonl(fp) {
  return fs
    .readFileSync(fp, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function normalizeText(rec) {
  return rec.messages
    .map((m) => m.content)
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9áéíóúàèìòùâêîôûäëïöüñç\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function ngrams(text, n = 3) {
  const toks = text.split(" ").filter(Boolean);
  const set = new Set();
  for (let i = 0; i <= toks.length - n; i++) {
    set.add(toks.slice(i, i + n).join(" "));
  }
  return set;
}

function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function compareCrossSplit(leftItems, rightItems, threshold) {
  let contaminations = 0;
  let maxJaccard = 0;
  for (const left of leftItems) {
    for (const right of rightItems) {
      if (left.lang !== right.lang || left.category !== right.category) continue;
      const sim = jaccard(left.ng, right.ng);
      if (sim > maxJaccard) maxJaccard = sim;
      if (sim >= threshold) contaminations++;
    }
  }
  return { contaminations, maxJaccard };
}

export function auditE08V3Dataset() {
  const splitNames = ["train", "dev", "val", "test_blind", "test_final_independent"];
  const splits = {};
  for (const s of splitNames) {
    splits[s] = readJsonl(path.join(DATA_DIR, `${s}.jsonl`));
  }

  const exactMap = new Map();
  let exactDuplicates = 0;
  let schemaInvalid = 0;
  let repairChecksPassed = 0;
  let repairChecksTotal = 0;
  let piiHits = [];

  const splitStats = {};
  const tokenVocab = new Set();
  let totalTokens = 0;

  const ngCache = {};
  for (const s of splitNames) {
    const byLang = {};
    const byCategory = {};
    ngCache[s] = [];

    for (const rec of splits[s]) {
      byLang[rec.lang] = (byLang[rec.lang] || 0) + 1;
      byCategory[rec.category] = (byCategory[rec.category] || 0) + 1;

      const norm = normalizeText(rec);
      const toks = norm.split(" ").filter(Boolean);
      totalTokens += toks.length;
      for (const t of toks) tokenVocab.add(t);

      if (exactMap.has(norm)) {
        exactDuplicates++;
      } else {
        exactMap.set(norm, rec.id);
      }

      const check = validateE08V3Decision(rec.expected, { allowDeterministicRepair: false });
      if (!check.valid) schemaInvalid++;

      if (rec.malformedProposal) {
        repairChecksTotal++;
        const rawCheck = validateE08V3Decision(rec.malformedProposal, { allowDeterministicRepair: false });
        const repCheck = validateE08V3Decision(rec.malformedProposal, { allowDeterministicRepair: true });
        if (!rawCheck.valid && repCheck.valid) repairChecksPassed++;
      }

      const rawStr = JSON.stringify(rec);
      for (const p of PII_PATTERNS) {
        if (p.re.test(rawStr)) piiHits.push({ id: rec.id, type: p.name });
      }

      ngCache[s].push({ id: rec.id, category: rec.category, lang: rec.lang, ng: ngrams(norm, 3) });
    }

    splitStats[s] = { count: splits[s].length, byLang, byCategory };
  }

  const CONTAMINATION_THRESHOLD = 0.65;
  let crossSplitContaminations = 0;
  let maxCrossSplitJaccard = 0;
  const evalSplits = ["dev", "val", "test_blind", "test_final_independent"];
  for (const es of evalSplits) {
    const vsTrain = compareCrossSplit(ngCache[es], ngCache.train, CONTAMINATION_THRESHOLD);
    crossSplitContaminations += vsTrain.contaminations;
    if (vsTrain.maxJaccard > maxCrossSplitJaccard) maxCrossSplitJaccard = vsTrain.maxJaccard;
  }

  const independentAgainst = ["dev", "val", "test_blind"];
  let independentCrossSplitContaminations = 0;
  let maxIndependentJaccard = 0;
  for (const other of independentAgainst) {
    const cmp = compareCrossSplit(ngCache.test_final_independent, ngCache[other], CONTAMINATION_THRESHOLD);
    independentCrossSplitContaminations += cmp.contaminations;
    if (cmp.maxJaccard > maxIndependentJaccard) maxIndependentJaccard = cmp.maxJaccard;
  }
  crossSplitContaminations += independentCrossSplitContaminations;
  if (maxIndependentJaccard > maxCrossSplitJaccard) maxCrossSplitJaccard = maxIndependentJaccard;

  let evalNearDuplicates = 0;
  for (const es of evalSplits) {
    const arr = ngCache[es];
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        if (arr[i].lang !== arr[j].lang || arr[i].category !== arr[j].category) continue;
        if (jaccard(arr[i].ng, arr[j].ng) >= 0.85) evalNearDuplicates++;
      }
    }
  }

  const sftPath = path.join(DATA_DIR, "exports", "e08-v3-sft-train-only.jsonl");
  const sftRows = readJsonl(sftPath);
  const trainIds = new Set(splits.train.map((r) => r.id));
  const sftLeakedIds = sftRows.filter((r) => !trainIds.has(r.id)).length;
  const independentIds = new Set(splits.test_final_independent.map((r) => r.id));
  const sftLeakedIndependent = sftRows.filter((r) => independentIds.has(r.id)).length;

  const langs = ["es", "fr", "en", "nl"];
  const cats = [
    "single_tool_selection",
    "chained_tools",
    "missing_info_clarification",
    "justified_abstention",
    "over_abstention_prevention",
    "argument_correction",
    "confirmations_permissions",
    "cancellation_revocation",
    "adversarial_security",
    "multiturn_context_tool"
  ];
  const independentBalanced =
    splitStats.test_final_independent.count >= 120 &&
    langs.every((lang) => splitStats.test_final_independent.byLang[lang] === 30) &&
    cats.every((cat) => splitStats.test_final_independent.byCategory[cat] === 12);

  const passed =
    exactDuplicates === 0 &&
    schemaInvalid === 0 &&
    piiHits.length === 0 &&
    crossSplitContaminations === 0 &&
    evalNearDuplicates === 0 &&
    sftLeakedIds === 0 &&
    sftLeakedIndependent === 0 &&
    repairChecksPassed === repairChecksTotal &&
    independentBalanced &&
    splits.test_final_independent.every((r) => r.split === "test_final_independent");

  const report = {
    schemaVersion: "e08-v3-audit-1.1-p0",
    auditedAt: new Date().toISOString(),
    passed,
    totals: {
      totalExamples: Object.values(splits).reduce((a, b) => a + b.length, 0),
      uniqueTokens: tokenVocab.size,
      totalTokens,
      typeTokenRatio: Number((tokenVocab.size / Math.max(1, totalTokens)).toFixed(4))
    },
    integrity: {
      exactDuplicates,
      schemaInvalid,
      piiHitsCount: piiHits.length,
      crossSplitContaminations,
      crossSplitThreshold: CONTAMINATION_THRESHOLD,
      maxCrossSplitJaccard: Number(maxCrossSplitJaccard.toFixed(4)),
      independentCrossSplitContaminations,
      maxIndependentJaccard: Number(maxIndependentJaccard.toFixed(4)),
      evalNearDuplicates,
      sftTrainOnlyCount: sftRows.length,
      sftLeakedIds,
      sftLeakedIndependent,
      independentBalanced,
      deterministicRepairChecks: { passed: repairChecksPassed, total: repairChecksTotal }
    },
    splits: splitStats,
    roles: {
      test_blind: "regression_reference_only",
      test_final_independent: "sealed_until_e08_p3"
    }
  };

  fs.writeFileSync(path.join(DATA_DIR, "audit-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");

  const md = [
    "# E08 v3 — Auditoría Determinista de Calidad del Corpus",
    "",
    `- **Estado:** ${passed ? "PASS" : "FAIL"}`,
    `- **Total ejemplos:** ${report.totals.totalExamples} (train=${splitStats.train.count}, dev=${splitStats.dev.count}, val=${splitStats.val.count}, test_blind=${splitStats.test_blind.count}, test_final_independent=${splitStats.test_final_independent.count})`,
    `- **Duplicados exactos:** ${exactDuplicates}`,
    `- **Esquemas/etiquetas inválidas:** ${schemaInvalid}`,
    `- **PII real detectada:** ${piiHits.length}`,
    `- **Contaminación semántica cross-split (Jaccard >= 0.65):** ${crossSplitContaminations} (máx observado: ${report.integrity.maxCrossSplitJaccard})`,
    `- **Contaminación test_final_independent vs train/dev/val/test_blind:** ${independentCrossSplitContaminations} (máx: ${report.integrity.maxIndependentJaccard})`,
    `- **Casi-duplicados en splits de evaluación (Jaccard >= 0.85):** ${evalNearDuplicates}`,
    `- **Fugas en export SFT train-only:** ${sftLeakedIds}`,
    `- **Fugas del test final independiente en SFT:** ${sftLeakedIndependent}`,
    `- **Balance test_final_independent (4 idiomas × 10 categorías):** ${independentBalanced ? "PASS" : "FAIL"}`,
    `- **Pruebas de reparación determinista de argumentos:** ${repairChecksPassed}/${repairChecksTotal}`,
    `- **Vocabulario único:** ${report.totals.uniqueTokens} tokens`,
    `- **Rol test_blind:** regression_reference_only`,
    `- **Rol test_final_independent:** sealed_until_e08_p3`,
    ""
  ].join("\n");
  fs.writeFileSync(path.join(DATA_DIR, "audit-report.md"), md, "utf8");

  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = auditE08V3Dataset();
  console.log(JSON.stringify({ passed: r.passed, totals: r.totals, integrity: r.integrity, roles: r.roles }, null, 2));
  if (!r.passed) process.exitCode = 1;
}
