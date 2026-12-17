import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { reply } from "../src/conversation.mjs";
import {
  createOllamaProvider,
  createStubProvider,
  providerChat,
  sanitizeProviderError
} from "../src/model-provider.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";

test("rechaza un destino que no sea loopback de Ollama", () => {
  assert.throws(() => createOllamaProvider({ model: "qwen3.5:4b", endpoint: "http://example.com:11434" }), /127\.0\.0\.1/);
});

test("sustituir el proveedor no altera recibos de memoria", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-provider-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const founder = { source: "unavailable", verified: false, title: "Sin verificar.", projects: {}, history: [], disclaimer: "x" };

  const saved = await reply({ text: "recuerda dato ficticio de proveedor", memory, session, founder, modelProvider: createStubProvider() });
  assert.equal(saved.receipt.estado, "confirmada");
  assert.equal(saved.modelUsed, false);

  const stub = createStubProvider({ text: "respuesta A" });
  const chatA = await reply({
    text: "hola proveedor A",
    memory,
    session,
    founder,
    modelProvider: stub
  });
  assert.equal(chatA.modelUsed, true);
  assert.match(chatA.text, /respuesta A/);

  const chatB = await reply({
    text: "hola proveedor B",
    memory,
    session,
    founder,
    modelProvider: createStubProvider({ text: "respuesta B" })
  });
  assert.equal(chatB.modelUsed, true);
  assert.match(chatB.text, /respuesta B/);

  const listed = memory.list();
  assert.equal(listed[0].valor, "dato ficticio de proveedor");
  assert.equal(memory.exportAll().receipts.filter(r => r.estado === "confirmada").length, 1);
  await memory.close();
  await session.close();
});

test("sin proveedor, la conversación abierta se abstiene", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-provider-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const founder = { source: "unavailable", verified: false, title: "Sin verificar.", projects: {}, history: [], disclaimer: "x" };
  const turn = await reply({ text: "conversación sin modelo", memory, session, founder, modelProvider: null });
  assert.equal(turn.failed, true);
  assert.match(turn.text, /127\.0\.0\.1:11434/);
  await memory.close();
  await session.close();
});

test("sanitiza URLs en errores del proveedor", () => {
  const clean = sanitizeProviderError("falló en https://secret.example/api");
  assert.equal(clean.includes("https://"), false);
  assert.match(clean, /\[redactado\]/);
});

test("providerChat devuelve null sin proveedor", () => {
  assert.equal(providerChat(null), null);
});