#!/usr/bin/env node
/**
 * Preflight CPU-only LL04-MISTRAL-BAKEOFF-01.
 * 0 GPU, 0 API de pago, 0 descarga de pesos, 0 inferencia live.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateBakeoffPilotCorpus } from "../src/master/ll04-bakeoff-corpus.mjs";
import { runCpuOnlyBakeoffPreflight } from "../src/master/ll04-inference-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const writeArtifacts = process.argv.includes("--write");
const live = process.argv.includes("--live-ollama") || process.argv.includes("--live");

if (live) {
  console.error("LIVE_INFERENCE_BLOCKED: este encargo es preflight CPU-only (fail-closed).");
  process.exit(2);
}

const { corpus, manifest } = generateBakeoffPilotCorpus();
const { report } = runCpuOnlyBakeoffPreflight();

if (writeArtifacts) {
  const evalDir = path.join(ROOT, "data/eval");
  await mkdir(evalDir, { recursive: true });
  await writeFile(path.join(evalDir, "ll04-bakeoff-pilot-corpus.json"), `${JSON.stringify(corpus, null, 2)}\n`);
  await writeFile(path.join(evalDir, "ll04-bakeoff-pilot-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

const summary = {
  bakeoff_id: report.bakeoff_id,
  mode: report.mode,
  inference_executed: report.inference_executed,
  gpu_used: report.gpu_used,
  paid_api_invoked: report.paid_api_invoked,
  weights_downloaded: report.weights_downloaded,
  household_count: manifest.household_count,
  horizon_days: manifest.horizon_days,
  informative_transitions: manifest.informative_transitions,
  idle_days_without_inference: manifest.idle_days_without_inference,
  languages: manifest.languages,
  profiles: manifest.profiles,
  adapters: report.adapters.map((row) => ({
    adapter_id: row.adapter_id,
    inference_executed: row.inference_executed,
    intelligence_evidence: row.intelligence_evidence
  })),
  budget: report.budget.this_phase,
  viability: report.budget.viability,
  disclaimer: report.disclaimer,
  hash: report.hashes.report
};

console.log(JSON.stringify(summary, null, 2));
