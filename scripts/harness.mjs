#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reply } from "../src/conversation.mjs";
import { runHarness } from "../src/harness.mjs";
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

async function main() {
  const input = path.resolve(argument("--input", path.join(root, "data/eval/harness-v0.jsonl")));
  const cases = (await readFile(input, "utf8")).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const dir = await mkdtemp(path.join(tmpdir(), "kort-harness-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const founder = {
    source: "unavailable",
    verified: false,
    observedAt: null,
    freshness: "sin-fecha",
    title: "Sin verificar.",
    projects: {},
    history: [],
    disclaimer: "El registro no indica si el equipo está encendido ni si hay un proceso en ejecución."
  };
  try {
    const results = await runHarness(cases, text => reply({ text, memory, session, founder, chat: null }));
    const failed = results.filter(item => !item.ok);
    console.log(JSON.stringify({ casos: results.length, fallos: failed.length, resultados: results }));
    if (failed.length) process.exitCode = 1;
  } finally {
    await memory.close();
    await session.close();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
