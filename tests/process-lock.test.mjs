import test from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openMemory } from "../src/memory-store.mjs";

const worker = fileURLToPath(new URL("./lock-worker.mjs", import.meta.url));

function hold(dir) {
  const child = fork(worker, [dir], { stdio: ["ignore", "ignore", "ignore", "ipc"] });
  const ready = once(child, "message").then(([message]) => {
    if (!message?.ok) throw new Error("El proceso no llegó a guardar");
  });
  return { child, ready };
}

async function stopped(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await once(child, "exit");
}

test("otro proceso no escribe y, al cerrar, la reapertura conserva el recibo", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-lock-"));
  const held = hold(dir);
  await held.ready;
  await assert.rejects(openMemory(dir), /escritor/);
  held.child.send("close");
  await stopped(held.child);
  const again = await openMemory(dir);
  const data = again.exportAll();
  assert.equal(data.memories[0].valor, "dato ficticio de bloqueo");
  assert.equal(data.receipts[0].estado, "confirmada");
  await again.close();
});

test("un bloqueo de un proceso ya terminado se recupera sin perder el recibo", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-lock-"));
  const held = hold(dir);
  await held.ready;
  held.child.kill("SIGKILL");
  await stopped(held.child);
  const again = await openMemory(dir);
  const data = again.exportAll();
  assert.equal(data.memories.length, 1);
  assert.equal(data.receipts.filter(item => item.estado === "confirmada").length, 1);
  await again.close();
});

test("un archivo de bloqueo con un proceso inexistente no impide reabrir", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-lock-"));
  await writeFile(path.join(dir, ".memoria.lock"), JSON.stringify({ pid: 2147483646, token: "viejo", at: 1 }));
  const memory = await openMemory(dir);
  const saved = await memory.remember("dato ficticio tras recuperación");
  assert.equal(saved.receipt.estado, "confirmada");
  await memory.close();
});
