import test from "node:test";
import assert from "node:assert/strict";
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

test("el harness puntuado no necesita un modelo", async () => {
  const cases = (await readFile(path.join(root, "data/eval/harness-v0.jsonl"), "utf8"))
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line));
  const dir = await mkdtemp(path.join(tmpdir(), "kort-harness-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const founder = {
    source: "unavailable",
    verified: false,
    title: "Sin verificar.",
    projects: {},
    history: [],
    disclaimer: "El registro no indica si el equipo está encendido ni si hay un proceso en ejecución."
  };
  const results = await runHarness(cases, text => reply({ text, memory, session, founder, chat: null }));
  assert.equal(results.every(item => item.ok), true, JSON.stringify(results));
  await memory.close();
  await session.close();
});

test("el contrato de una aplicación local no crea otra memoria", async () => {
  const contract = JSON.parse(await readFile(path.join(root, "data/contracts/aplicacion-local-v0.json"), "utf8"));
  assert.equal(contract.lectura, "solo-lectura");
  assert.match(contract.memoria, /única memoria/);
  assert.ok(contract.prohibido.includes("despachar un trabajo"));
  const finance = JSON.parse(await readFile(path.join(root, "data/demo/finance-synthetic.json"), "utf8"));
  for (const item of [...finance.current.assets, ...finance.current.liabilities]) {
    assert.equal(typeof item.id, "string");
    assert.equal(typeof item.label, "string");
    assert.equal(typeof item.source, "string");
  }
});
