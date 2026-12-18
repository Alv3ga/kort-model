import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openMemory } from "../src/memory-store.mjs";
import { transitionReceipt } from "../src/receipts.mjs";

const REQUIRED_MEMORY = ["id", "origen", "fecha", "valor", "estado", "version"];
const REQUIRED_RECEIPT = ["id", "accion", "estado", "recuerdoId", "detalle", "fecha"];

test("los ejemplos en español e inglés conservan el origen al corregir", async () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/contracts/memoria-v0.json");
  const contract = JSON.parse(await readFile(file, "utf8"));
  for (const example of [contract.memoria.es, contract.memoria.en]) {
    for (const key of REQUIRED_MEMORY) assert.equal(typeof example[key] === "string" || typeof example[key] === "number", true, key);
    assert.equal(example.historial[0].valor === example.valor, false);
    assert.equal(example.historial.at(-1).valor, example.valor);
    assert.equal(example.origen, example.historial.length ? example.origen : "");
  }
  assert.equal(contract.recibos.solicitada.estado, "solicitada");
  assert.equal(contract.recibos.confirmada.estado, "confirmada");
  assert.equal(contract.recibos.fallida.estado, "fallida");
  assert.equal(contract.recibos.fallida.accion, "avisar");
  assert.notEqual(contract.recibos.fallida.estado, "confirmada");
  for (const receipt of Object.values(contract.recibos)) {
    for (const key of REQUIRED_RECEIPT) assert.ok(key in receipt);
  }
  assert.throws(() => transitionReceipt(contract.recibos.fallida, "confirmada"));
  assert.throws(() => transitionReceipt(contract.recibos.solicitada, "confirmada"));
});

test("la exportación usa el mismo contrato y no borra el origen", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-contract-"));
  const memory = await openMemory(dir);
  const saved = await memory.remember("prefiero entrenar los lunes");
  await memory.correct(saved.memory.id, "prefiero entrenar los martes");
  const exported = memory.exportAll().memories[0];
  for (const key of REQUIRED_MEMORY) assert.ok(key in exported);
  assert.equal(exported.origen, "conversacion");
  assert.equal(exported.historial[0].valor, "prefiero entrenar los lunes");
  assert.equal(exported.receipts, undefined);
  const receipt = memory.exportAll().receipts.at(-1);
  for (const key of REQUIRED_RECEIPT) assert.ok(key in receipt);
  assert.equal(receipt.estado, "confirmada");
});
