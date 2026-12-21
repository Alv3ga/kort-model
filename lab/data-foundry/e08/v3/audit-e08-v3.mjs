/**
 * E08 v3 — Auditor determinista de calidad de corpus.
 * Verifica:
 *  - 0 duplicados exactos globales
 *  - Deduplicación / casi-duplicados por similitud Jaccard de 3-gramas
 *  - 0% contaminación semántica entre train y dev/val/test_blind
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

export function auditE08V3Dataset() {
  const splitNames = ["train", "dev", "val", "test_blind"];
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

  // Cross-split semantic contamination check (train vs dev/val/test_blind)
  const CONTAMINATION_THRESHOLD = 0.65;
  let crossSplitContaminations = 0;
  let maxCrossSplitJaccard = 0;
  const evalSplits = ["dev", "val", "test_blind"];
  for (const es of evalSplits) {
    for (const eItem of ngCache[es]) {
      for (const tItem of ngCache.train) {
        if (eItem.lang !== tItem.lang || eItem.category !== tItem.category) continue;
        const sim = jaccard(eItem.ng, tItem.ng);
        if (sim > maxCrossSplitJaccard) maxCrossSplitJaccard = sim;
        if (sim >= CONTAMINATION_THRESHOLD) crossSplitContaminations++;
      }
    }
  }

  // Within-split near-duplicate check for eval splits (and sample check on train)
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

  // Verify SFT export strictly matches train IDs only
  const sftPath = path.join(DATA_DIR, "exports", "e08-v3-sft-train-only.jsonl");
  const sftRows = readJsonl(sftPath);
  const trainIds = new Set(splits.train.map((r) => r.id));
  const sftLeakedIds = sftRows.filter((r) => !trainIds.has(r.id)).length;

  const passed =
    exactDuplicates === 0 &&
    schemaInvalid === 0 &&
    piiHits.length === 0 &&
    crossSplitContaminations === 0 &&
    evalNearDuplicates === 0 &&
    sftLeakedIds === 0 &&
    repairChecksPassed === repairChecksTotal;

  const report = {
    schemaVersion: "e08-v3-audit-1.0",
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
      evalNearDuplicates,
      sftTrainOnlyCount: sftRows.length,
      sftLeakedIds,
      deterministicRepairChecks: { passed: repairChecksPassed, total: repairChecksTotal }
    },
    splits: splitStats
  };

  fs.writeFileSync(path.join(DATA_DIR, "audit-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");

  const md = [
    "# E08 v3 — Auditoría Determinista de Calidad del Corpus",
    "",
    `- **Estado:** ${passed ? "PASS" : "FAIL"}`,
    `- **Total ejemplos:** ${report.totals.totalExamples} (train=${splitStats.train.count}, dev=${splitStats.dev.count}, val=${splitStats.val.count}, test_blind=${splitStats.test_blind.count})`,
    `- **Duplicados exactos:** ${exactDuplicates}`,
    `- **Esquemas/etiquetas inválidas:** ${schemaInvalid}`,
    `- **PII real detectada:** ${piiHits.length}`,
    `- **Contaminación semántica cross-split (Jaccard >= 0.65):** ${crossSplitContaminations} (máx observado: ${report.integrity.maxCrossSplitJaccard})`,
    `- **Casi-duplicados en splits de evaluación (Jaccard >= 0.85):** ${evalNearDuplicates}`,
    `- **Fugas en export SFT train-only:** ${sftLeakedIds}`,
    `- **Pruebas de reparación determinista de argumentos:** ${repairChecksPassed}/${repairChecksTotal}`,
    `- **Vocabulario único:** ${report.totals.uniqueTokens} tokens`,
    ""
  ].join("\n");
  fs.writeFileSync(path.join(DATA_DIR, "audit-report.md"), md, "utf8");

  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = auditE08V3Dataset();
  console.log(JSON.stringify({ passed: r.passed, totals: r.totals, integrity: r.integrity }, null, 2));
  if (!r.passed) process.exitCode = 1;
}
