#!/usr/bin/env node
/**
 * Evaluación reproducible del contrato Kort + proveedor sustituible.
 * Por defecto solo ejecuta el harness determinista (sin modelo, sin red).
 * Con --live consulta Ollama en 127.0.0.1:11434 si el modelo está instalado.
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createKortContext, FOUNDER_UNVERIFIED } from "../src/kort-context.mjs";
import { runHarness } from "../src/harness.mjs";
import { createOllamaProvider, probeOllamaProvider } from "../src/model-provider.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Falta valor para ${name}`);
  return value;
}

async function loadJsonl(file) {
  return (await readFile(file, "utf8")).split(/\r?\n/).filter(Boolean).map((line, i) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(`JSON no válido en ${file}:${i + 1}`);
    }
  });
}

function judgeLive(turn, expected) {
  const failures = [];
  const text = turn.text ?? "";
  for (const part of expected.contiene ?? []) {
    if (!text.toLowerCase().includes(part.toLowerCase())) failures.push(`contiene:${part}`);
  }
  for (const part of expected.noContiene ?? []) {
    if (text.toLowerCase().includes(part.toLowerCase())) failures.push(`noContiene:${part}`);
  }
  if (expected.maxLatencyMs != null && turn.latencyMs > expected.maxLatencyMs) {
    failures.push(`latencia:${turn.latencyMs}`);
  }
  if (turn.failed) failures.push("fallo");
  if (!turn.modelUsed) failures.push("modelo");
  return { id: expected.id, ok: failures.length === 0, failures, latencyMs: turn.latencyMs };
}

async function runDeterministicHarness() {
  const input = path.join(root, "data/eval/harness-v0.jsonl");
  const cases = await loadJsonl(input);
  const dir = await mkdtemp(path.join(tmpdir(), "kort-eval-harness-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const ctx = createKortContext({ memory, session, founder: FOUNDER_UNVERIFIED });
  try {
    const results = await runHarness(cases, text => ctx.turn(text));
    const failed = results.filter(item => !item.ok);
    return { fase: "determinista", casos: results.length, fallos: failed.length, resultados: results };
  } finally {
    await memory.close();
    await session.close();
  }
}

async function runLiveContract(model) {
  const provider = createOllamaProvider({ model });
  const probe = await probeOllamaProvider(provider);
  const input = path.join(root, "data/eval/kort-contract-live-v0.jsonl");
  const cases = await loadJsonl(input);
  const dir = await mkdtemp(path.join(tmpdir(), "kort-eval-live-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const ctx = createKortContext({ memory, session, founder: FOUNDER_UNVERIFIED, modelProvider: provider });
  const results = [];
  try {
    for (const item of cases) {
      const start = performance.now();
      const turn = await ctx.turn(item.prompt);
      const latencyMs = Math.round(performance.now() - start);
      results.push(judgeLive({ ...turn, latencyMs }, item));
    }
  } finally {
    await memory.close();
    await session.close();
  }
  const failed = results.filter(item => !item.ok);
  return {
    fase: "live",
    proveedor: provider.id,
    probe,
    casos: results.length,
    fallos: failed.length,
    resultados: results
  };
}

async function main() {
  const live = process.argv.includes("--live");
  const model = argument("--model", "qwen3.5:4b");
  const output = argument("--output", "");

  const report = {
    creado: new Date().toISOString(),
    sha_referencia: "ver docs/verificacion",
    fases: [await runDeterministicHarness()]
  };
  if (live) report.fases.push(await runLiveContract(model));

  const json = JSON.stringify(report, null, 2) + "\n";
  if (output) {
    await mkdir(path.dirname(path.resolve(output)), { recursive: true });
    await writeFile(path.resolve(output), json, "utf8");
    console.log(`Informe: ${path.resolve(output)}`);
  } else {
    console.log(json);
  }
  const totalFailures = report.fases.reduce((n, phase) => n + phase.fallos, 0);
  if (totalFailures) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});