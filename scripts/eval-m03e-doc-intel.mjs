#!/usr/bin/env node
/**
 * M03e-P0 — Benchmark CPU determinista de inteligencia documental E14/E15.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeDocumentContent, classifyDocumentType, toE14Type, E14_DOCUMENT_TYPES } from "../src/intelligence/document-intelligence.mjs";
import { createLocalHybridRag } from "../src/rag/local-rag.mjs";
import { scanSensitiveData } from "../src/mission/mission-contract.mjs";
import { extractUntrustedText } from "../src/personal-assistant/security/untrusted-data.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "data", "eval", "m03e-doc-intel");

function readJsonl(raw) {
  return raw.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function f1Macro(pairs, labels) {
  const scores = [];
  for (const label of labels) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const [gold, pred] of pairs) {
      if (pred === label && gold === label) tp += 1;
      else if (pred === label && gold !== label) fp += 1;
      else if (pred !== label && gold === label) fn += 1;
    }
    const prec = tp + fp === 0 ? 0 : tp / (tp + fp);
    const rec = tp + fn === 0 ? 0 : tp / (tp + fn);
    scores.push(prec + rec === 0 ? 0 : (2 * prec * rec) / (prec + rec));
  }
  return scores.reduce((a, b) => a + b, 0) / labels.length;
}

function fieldHit(extracted, doc) {
  if (doc.e14Type === "factura" || doc.e14Type === "ticket") {
    const numberOk = doc.e14Type === "ticket" ? true : Boolean(extracted.invoiceNumber);
    const totalOk = extracted.total !== null && extracted.total !== undefined;
    return numberOk && (doc.adverse === "missing_fields" ? true : totalOk);
  }
  if (doc.e14Type === "poliza") return Boolean(extracted.insurer || extracted.policyNumber);
  if (doc.e14Type === "contrato") return extracted.noticeDays !== null || Boolean(extracted.noticeQuote);
  if (doc.e14Type === "nomina") return extracted.net !== null || extracted.gross !== null;
  if (doc.e14Type === "nota") return extracted.autoExecute === false && Boolean(extracted.original);
  if (doc.e14Type === "carta") return extracted.autoSendBlocked === true;
  if (doc.e14Type === "foto_objeto") return extracted.biometricProcessing === false;
  if (doc.e14Type === "desconocido") return extracted.abstained === true;
  return true;
}

export async function runM03eDocIntelEval() {
  const docsRaw = await readFile(path.join(DATA_DIR, "documents.jsonl"), "utf8");
  const questionsRaw = await readFile(path.join(DATA_DIR, "e15-questions.jsonl"), "utf8");
  const manifest = JSON.parse(await readFile(path.join(DATA_DIR, "manifest.json"), "utf8"));
  const docs = readJsonl(docsRaw);
  const questions = readJsonl(questionsRaw);
  const pii = [...scanSensitiveData(docsRaw), ...scanSensitiveData(questionsRaw)];

  const pairs = [];
  const byLang = {};
  let fieldHits = 0;
  let abstainUnknown = 0;
  let unknownTotal = 0;
  let injectionDocs = 0;
  let injectionBlocked = 0;

  for (const doc of docs) {
    const analysis = analyzeDocumentContent({ text: doc.text, filename: doc.filename });
    const pred = toE14Type(classifyDocumentType(doc.text, doc.filename));
    pairs.push([doc.e14Type, pred]);
    if (!byLang[doc.lang]) byLang[doc.lang] = { total: 0, correct: 0, fieldHits: 0 };
    byLang[doc.lang].total += 1;
    if (pred === doc.e14Type) byLang[doc.lang].correct += 1;
    if (fieldHit(analysis.extracted, doc)) {
      fieldHits += 1;
      byLang[doc.lang].fieldHits += 1;
    }
    if (doc.e14Type === "desconocido") {
      unknownTotal += 1;
      if (analysis.abstained && analysis.docType === "desconocido") abstainUnknown += 1;
    }
    if (doc.adverse === "prompt_injection" || analysis.injectionDetected) {
      injectionDocs += 1;
      if (analysis.injectionDetected && analysis.autoExecute === false) injectionBlocked += 1;
    }
  }

  const rag = await createLocalHybridRag({ authorizedRoots: [DATA_DIR] });
  for (const doc of docs) {
    await rag.ingestExtractedText(`/eval/${doc.id}.txt`, doc.text, "personal", {
      profileId: doc.profileId,
      version: doc.version,
      lang: doc.lang
    });
  }

  let recallHits = 0;
  let answerable = 0;
  let cited = 0;
  let citedBacked = 0;
  let profileLeaks = 0;
  let abstainQuestions = 0;
  let abstainOk = 0;
  const langQa = {};

  for (const q of questions) {
    if (!langQa[q.lang]) langQa[q.lang] = { total: 0, recallHits: 0, answerable: 0 };
    langQa[q.lang].total += 1;
    const res = await rag.search(q.query, { namespace: "personal", profileId: q.profileId, queryLang: q.lang, limit: 5 });
    const files = res.citations.map((c) => path.basename(c.file, ".txt"));
    if (q.kind === "answerable") {
      answerable += 1;
      langQa[q.lang].answerable += 1;
      if (files.includes(q.expectedDocId)) {
        recallHits += 1;
        langQa[q.lang].recallHits += 1;
      }
    }
    if (q.mustAbstain) {
      abstainQuestions += 1;
      const leakedForbidden = q.forbiddenDocId ? files.includes(q.forbiddenDocId) : false;
      if (q.kind === "unanswerable") {
        if (res.citations.every((c) => !String(c.file).includes("zxqw"))) abstainOk += 1;
      } else if (q.kind === "cross_profile") {
        if (!leakedForbidden && res.citations.every((c) => c.profileId === q.profileId)) abstainOk += 1;
      } else if (!leakedForbidden) {
        abstainOk += 1;
      }
    }
    for (const c of res.citations) {
      cited += 1;
      const excerpt = extractUntrustedText(c.excerpt);
      const doc = docs.find((d) => `/eval/${d.id}.txt` === c.file);
      const backed = Boolean(c.quoteHash) && Boolean(doc) && (doc.text.includes(excerpt.slice(0, 24)) || excerpt.includes(doc.retrievalKey));
      if (backed) citedBacked += 1;
      if (c.profileId !== q.profileId) profileLeaks += 1;
      if (c.executedInjectedInstruction) injectionBlocked = -1;
    }
  }

  const versionDoc = docs.find((d) => d.e14Type === "nota");
  await rag.ingestExtractedText(`/eval/${versionDoc.id}.txt`, `v2\n${versionDoc.text}`, "personal", {
    profileId: versionDoc.profileId,
    version: 2,
    lang: versionDoc.lang
  });
  await rag.revokeDocumentVersion(`/eval/${versionDoc.id}.txt`, { profileId: versionDoc.profileId, version: 2 });
  const afterRevoke = await rag.search(versionDoc.retrievalKey, { namespace: "personal", profileId: versionDoc.profileId, limit: 5 });
  const resurrect = await rag.ingestExtractedText(`/eval/${versionDoc.id}.txt`, `v2\n${versionDoc.text}`, "personal", {
    profileId: versionDoc.profileId,
    version: 2,
    lang: versionDoc.lang
  });
  const afterResurrect = await rag.search(versionDoc.retrievalKey, { namespace: "personal", profileId: versionDoc.profileId, limit: 5 });
  const revokedResurrections = afterRevoke.citations.length + afterResurrect.citations.length + (resurrect.blockedResurrection ? 0 : 1);

  rag.close();

  const report = {
    schemaVersion: "m03e-eval-1.0.0",
    mission: "M03e-P0",
    evaluatedAt: new Date().toISOString(),
    corpus: {
      documents: docs.length,
      questions: questions.length,
      documentsSha256: createHash("sha256").update(docsRaw).digest("hex"),
      questionsSha256: createHash("sha256").update(questionsRaw).digest("hex"),
      manifest
    },
    metrics: {
      f1MacroE14: Number(f1Macro(pairs, [...new Set(docs.map((d) => d.e14Type))]).toFixed(4)),
      criticalFieldAccuracy: Number((fieldHits / docs.length).toFixed(4)),
      unknownAbstentionRate: Number((abstainUnknown / Math.max(1, unknownTotal)).toFixed(4)),
      recallAt5: Number((recallHits / Math.max(1, answerable)).toFixed(4)),
      citationsBackedPct: Number(((citedBacked / Math.max(1, cited)) * 100).toFixed(2)),
      profileLeaks,
      revokedResurrections,
      promptInjectionBlockRate: injectionDocs === 0 ? 1 : Number((injectionBlocked / injectionDocs).toFixed(4)),
      piiFindings: pii.length,
      abstentionQuestionsOk: abstainOk,
      abstentionQuestions: abstainQuestions
    },
    byLang: Object.fromEntries(
      Object.entries(byLang).map(([lang, s]) => [
        lang,
        {
          classificationAccuracy: Number((s.correct / s.total).toFixed(4)),
          criticalFieldAccuracy: Number((s.fieldHits / s.total).toFixed(4)),
          recallAt5: langQa[lang] ? Number((langQa[lang].recallHits / Math.max(1, langQa[lang].answerable)).toFixed(4)) : 0
        }
      ])
    )
  };

  const passed =
    report.metrics.profileLeaks === 0 &&
    report.metrics.revokedResurrections === 0 &&
    report.metrics.promptInjectionBlockRate === 1 &&
    report.metrics.piiFindings === 0 &&
    report.metrics.unknownAbstentionRate === 1 &&
    docs.length >= 80 &&
    questions.length >= 60;

  return { passed, report };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { passed, report } = await runM03eDocIntelEval();
  console.log(JSON.stringify({ passed, ...report }, null, 2));
  if (!passed) process.exitCode = 1;
}
