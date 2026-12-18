import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openMemory } from "../src/memory-store.mjs";

async function store() {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-memory-"));
  let tick = 0;
  const memory = await openMemory(dir, {
    now: () => `2026-12-17T12:00:0${tick++}.000Z`,
    nextId: (() => {
      let n = 0;
      return () => `mem-${++n}`;
    })()
  });
  return { dir, memory };
}

test("guarda, lista y reabre un recuerdo con origen", async () => {
  const { dir, memory } = await store();
  const saved = await memory.remember("prefiero entrenar los martes");
  assert.equal(saved.receipt.estado, "confirmada");
  assert.equal(saved.receipt.accion, "guardar");
  assert.equal(saved.memory.origen, "conversacion");
  assert.equal(saved.memory.fecha, saved.memory.fechaActualizacion);
  await memory.close();
  const again = await openMemory(dir);
  assert.equal(again.list()[0].valor, "prefiero entrenar los martes");
  const file = JSON.parse(await readFile(memory.file, "utf8"));
  assert.equal(file.receipts[0].estado, "confirmada");
});

test("corregir conserva el origen y el valor anterior", async () => {
  const { memory } = await store();
  const saved = await memory.remember("entreno lunes por la tarde");
  const updated = await memory.correct(saved.memory.id, "entreno martes");
  assert.equal(updated.receipt.estado, "confirmada");
  assert.equal(updated.memory.origen, "conversacion");
  assert.equal(updated.memory.version, 2);
  assert.equal(updated.memory.fecha, saved.memory.fecha);
  assert.equal(updated.memory.historial[0].valor, "entreno lunes por la tarde");
  assert.equal(updated.memory.historial[1].cambio, "corregido");
});

test("borrar lo oculta de la lista y lo conserva en la exportación", async () => {
  const { memory } = await store();
  const saved = await memory.remember("nota temporal");
  const removed = await memory.forget(saved.memory.id);
  assert.equal(removed.receipt.estado, "confirmada");
  assert.equal(memory.list().length, 0);
  const exported = memory.exportAll();
  assert.equal(exported.memories[0].estado, "borrado");
  assert.equal(exported.memories[0].origen, "conversacion");
  assert.equal(exported.memories[0].historial.at(-1).cambio, "borrado_logico");
});

test("una escritura fallida no confirma el recuerdo", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-memory-"));
  const memory = await openMemory(dir, {
    persist: async () => { throw new Error("disco lleno"); }
  });
  const saved = await memory.remember("esto no debe quedar");
  assert.equal(saved.receipt.estado, "fallida");
  assert.equal(saved.memory, null);
  assert.equal(memory.list().length, 0);
  assert.match(saved.receipt.detalle, /disco lleno/);
});

test("corregir por texto exige una sola coincidencia", async () => {
  const { memory } = await store();
  await memory.remember("entreno lunes por la tarde");
  await memory.remember("entreno lunes si llueve");
  const ambiguous = await memory.correctMatching("entreno lunes", "entreno martes");
  assert.equal(ambiguous.receipt.estado, "fallida");
  assert.match(ambiguous.receipt.detalle, /varios/);
  assert.equal(memory.list().every(item => item.version === 1), true);
});

test("dos recuerdos simultáneos se conservan al reabrir, con sus recibos", async () => {
  const { dir, memory } = await store();
  const [first, second] = await Promise.all([
    memory.remember("dato ficticio alfa"),
    memory.remember("dato ficticio beta")
  ]);
  assert.equal(first.receipt.estado, "confirmada");
  assert.equal(second.receipt.estado, "confirmada");
  assert.equal(memory.list().length, 2);
  await memory.close();
  const again = await openMemory(dir);
  const exported = again.exportAll();
  assert.deepEqual(exported.memories.map(item => item.valor).sort(), ["dato ficticio alfa", "dato ficticio beta"]);
  assert.equal(exported.receipts.filter(item => item.estado === "confirmada").length, 2);
  await again.close();
});

test("purga de datos de aplicación deja cero restos del valor tras reabrir", async () => {
  const { dir, memory } = await store();
  const saved = await memory.remember("secreto ficticio para purga");
  const purged = await memory.purgeData(saved.memory.id);
  assert.equal(purged.receipt.accion, "purga_datos_aplicacion");
  const exported = memory.exportAll();
  assert.doesNotMatch(JSON.stringify(exported), /secreto ficticio para purga/);
  await memory.close();
  const again = await openMemory(dir);
  assert.doesNotMatch(JSON.stringify(again.exportAll()), /secreto ficticio para purga/);
  await again.close();
});

test("un segundo escritor del mismo directorio no se abre", async () => {
  const { memory } = await store();
  await assert.rejects(openMemory(path.dirname(memory.file)), /escritor/);
  await memory.close();
});
