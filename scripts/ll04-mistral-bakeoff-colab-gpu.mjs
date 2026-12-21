#!/usr/bin/env node
/**
 * Runner del bakeoff GPU LL04 para Colab.
 * verify-corpus y plan no llaman a Ollama.
 * resolve y run hablan solo con http://127.0.0.1:11434.
 * Sin --gpu-confirmed, run no publica métricas.
 */

import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { OLLAMA_LOOPBACK } from "../src/master/ll04-reference-adapters.mjs";
import {
  LL04_GPU_ABORT_ES,
  LL04_GPU_DEFAULTS,
  LL04_GPU_MODEL_SLOTS,
  assertGpuQuarantine,
  loadGpuPreflightFile,
  parseNvidiaSmiUsedMb,
  prepareGpuBakeoffPlan,
  renderGpuBakeoffMarkdown,
  resolveModelChain,
  runGpuModelBakeoff,
  summarizePlan
} from "../src/master/ll04-gpu-bakeoff.mjs";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function argValue(flag, fallback = null) {
  const index = process.argv.indexOf(flag);
  if (index === -1 || index + 1 >= process.argv.length) return fallback;
  return process.argv[index + 1];
}

function asBoolean(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  console.error(`Valor booleano inválido: ${value}`);
  process.exit(1);
}

function runConfigFromArgs() {
  return {
    maxCasesPerModel: Number(argValue("--max-cases", String(LL04_GPU_DEFAULTS.maxCasesPerModel))),
    runFullCorpus: asBoolean(argValue("--full", null), LL04_GPU_DEFAULTS.runFullCorpus),
    maxMinutesPerModel: Number(argValue("--max-minutes", String(LL04_GPU_DEFAULTS.maxMinutesPerModel))),
    unloadKeepAlive: Number(argValue("--unload-keep-alive", String(LL04_GPU_DEFAULTS.unloadKeepAlive)))
  };
}

async function readSlots() {
  const slotsPath = argValue("--slots");
  if (!slotsPath) return LL04_GPU_MODEL_SLOTS.map((slot) => ({ ...slot, fallbacks: [...slot.fallbacks] }));
  const parsed = JSON.parse(await readFile(path.resolve(ROOT, slotsPath), "utf8"));
  if (!Array.isArray(parsed) || parsed.length === 0) {
    console.error("La lista de modelos está vacía.");
    process.exit(1);
  }
  return parsed;
}

async function verifyCorpus() {
  const quarantine = assertGpuQuarantine();
  const plan = prepareGpuBakeoffPlan({ runFullCorpus: true, maxCasesPerModel: 1, maxMinutesPerModel: 12 });
  const summary = {
    ok: true,
    household_count: plan.manifest.household_count,
    horizon_days: plan.manifest.horizon_days,
    informative_transitions: plan.manifest.informative_transitions,
    languages: plan.manifest.languages,
    sha256: plan.manifest.hashes.corpus,
    synthetic_only: plan.corpus.synthetic_only,
    pii_present: plan.corpus.pii_present,
    e08_p2_training: quarantine.training,
    promotion_eligible: quarantine.promotion_eligible,
    sealed_splits_untouched: plan.manifest.sealed_splits_untouched
  };
  console.log(JSON.stringify(summary));
}

async function printPlan() {
  const plan = prepareGpuBakeoffPlan(runConfigFromArgs());
  console.log(JSON.stringify(summarizePlan(plan)));
}

async function pullTag(tag) {
  assertLoopbackGuard();
  let stdout = "";
  let stderr = "";
  try {
    const proc = await execFileAsync("ollama", ["pull", tag], {
      timeout: 30 * 60 * 1000,
      maxBuffer: 8 * 1024 * 1024
    });
    stdout = proc.stdout ?? "";
    stderr = proc.stderr ?? "";
  } catch (error) {
    const wrapped = new Error(String(error?.stderr || error?.stdout || error?.message || error).slice(0, 500));
    wrapped.stderr = String(error?.stderr ?? "");
    throw wrapped;
  }
  const tagsResponse = await fetch(`${OLLAMA_LOOPBACK}/api/tags`);
  if (!tagsResponse.ok) {
    throw new Error(`Ollama /api/tags HTTP ${tagsResponse.status}`);
  }
  const payload = await tagsResponse.json();
  const models = Array.isArray(payload?.models) ? payload.models : [];
  const match = models.find((row) => row?.name === tag || row?.name === `${tag}:latest` || row?.model === tag);
  const digest = String(match?.digest ?? "").trim();
  const pulled = String(match?.name ?? match?.model ?? "").trim();
  if (!pulled || !digest) {
    const detail = `${stdout}\n${stderr}`.trim().slice(0, 300);
    throw new Error(`DIGEST_MISSING ${tag} ${detail}`);
  }
  process.stderr.write(`pulled ${pulled} ${digest}\n`);
  return { tag: pulled, digest };
}

async function resolveModels() {
  const slots = await readSlots();
  const resolved = [];
  for (const slot of slots) {
    const row = await resolveModelChain({
      requestedTag: slot.requested_tag,
      fallbacks: slot.fallbacks ?? [],
      pullTag
    });
    resolved.push({ slot_id: slot.slot_id ?? slot.requested_tag, ...row });
    console.error(
      JSON.stringify({
        requested_tag: row.requested_tag,
        pulled_tag: row.pulled_tag,
        digest: row.digest,
        fallback_used: row.fallback_used,
        unavailable: row.unavailable
      })
    );
  }
  const out = argValue("--out");
  if (out) {
    const destination = path.resolve(ROOT, out);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, `${JSON.stringify(resolved, null, 2)}\n`);
  }
  console.log(JSON.stringify(resolved));
}

async function readUsedVramMb() {
  const { stdout } = await execFileAsync(
    "nvidia-smi",
    ["--query-gpu=memory.used", "--format=csv,noheader,nounits"],
    { timeout: 8000 }
  );
  const used = parseNvidiaSmiUsedMb(stdout);
  if (used === null) {
    throw new Error("nvidia-smi no devolvió memory.used");
  }
  return used;
}

async function readLoadedVramBytes() {
  const response = await fetch(`${OLLAMA_LOOPBACK}/api/ps`);
  if (!response.ok) throw new Error(`Ollama /api/ps HTTP ${response.status}`);
  const payload = await response.json();
  const models = Array.isArray(payload?.models) ? payload.models : [];
  return models.reduce((sum, row) => sum + (Number(row?.size_vram) || 0), 0);
}

async function unloadModel(tag) {
  const response = await fetch(`${OLLAMA_LOOPBACK}/api/generate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: tag, keep_alive: 0 })
  });
  if (!response.ok) {
    process.stderr.write(`unload ${tag} HTTP ${response.status}\n`);
  }
}

async function runBakeoff() {
  if (!process.argv.includes("--gpu-confirmed")) {
    console.error(LL04_GPU_ABORT_ES);
    console.error("GPU_NOT_CONFIRMED");
    process.exit(2);
  }
  const preflightPath = argValue("--preflight");
  if (!preflightPath) {
    console.error("Falta --preflight con la GPU medida por nvidia-smi.");
    process.exit(2);
  }
  const gpu = loadGpuPreflightFile(path.resolve(preflightPath));
  const resolvedPath = argValue("--resolved");
  if (!resolvedPath) {
    console.error("Falta --resolved con los tags y digests ya descargados.");
    process.exit(2);
  }
  const resolvedModels = JSON.parse(await readFile(path.resolve(ROOT, resolvedPath), "utf8"));
  const plan = prepareGpuBakeoffPlan(runConfigFromArgs());
  const report = await runGpuModelBakeoff({
    resolvedModels,
    plan,
    endpoint: OLLAMA_LOOPBACK,
    fetchImpl: fetch,
    gpuConfirmed: true,
    allowLiveInference: true,
    gpu,
    readVramMb: readUsedVramMb,
    readLoadedVramBytes,
    unloadModel
  });
  const outDir = path.resolve(ROOT, argValue("--out-dir", "runs/ll04-mistral-bakeoff-01-colab-gpu"));
  await mkdir(outDir, { recursive: true });
  const jsonPath = path.join(outDir, "ll04_gpu_bakeoff_report.json");
  const mdPath = path.join(outDir, "ll04_gpu_bakeoff_report.md");
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(mdPath, renderGpuBakeoffMarkdown(report));
  console.log(JSON.stringify({ ok: report.inference_executed === true, json: jsonPath, markdown: mdPath }));
  if (report.inference_executed !== true || report.gpu_used !== true || report.paid_api_invoked !== false) {
    process.exit(4);
  }
}

function assertLoopbackGuard() {
  if (OLLAMA_LOOPBACK !== "http://127.0.0.1:11434") {
    console.error("El endpoint de Ollama dejó de ser loopback.");
    process.exit(1);
  }
}

const command = process.argv[2];
if (command === "verify-corpus") {
  await verifyCorpus();
} else if (command === "plan") {
  await printPlan();
} else if (command === "resolve") {
  await resolveModels();
} else if (command === "run") {
  await runBakeoff();
} else {
  console.error("Uso: verify-corpus | plan | resolve | run");
  process.exit(1);
}
