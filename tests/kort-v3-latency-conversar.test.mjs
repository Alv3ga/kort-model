import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openMemory } from "../src/memory-store.mjs";
import { memorySession } from "../src/session.mjs";
import { reply } from "../src/conversation.mjs";
import { startConversationServer } from "../src/local-server.mjs";
import http from "node:http";

test("reply instrumenta coldStart, memoryMs, contextMs, modelMs y totalMs", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-lat-"));
  const memory = await openMemory(dir);
  const session = memorySession();
  try {
    const first = await reply({
      text: "hola kort",
      memory,
      session,
      founder: { source: "unavailable", verified: false, title: "Sin verificar.", projects: {}, history: [], disclaimer: "n/a" },
      financeText: null,
      chat: async () => "respuesta sintética",
    });
    assert.equal(first.latency.coldStart, true);
    assert.equal(typeof first.latency.memoryMs, "number");
    assert.equal(typeof first.latency.contextMs, "number");
    assert.ok(first.latency.modelMs >= 0);
    assert.ok(first.latency.totalMs >= 0);
    const second = await reply({
      text: "seguimos",
      memory,
      session,
      founder: { source: "unavailable", verified: false, title: "Sin verificar.", projects: {}, history: [], disclaimer: "n/a" },
      financeText: null,
      chat: async () => "segunda",
    });
    assert.equal(second.latency.coldStart, false);
  } finally {
    await memory.close();
  }
});

test("POST /conversar expone latencia real en la respuesta", async () => {
  const credential = "cc".repeat(32);
  const server = await startConversationServer({
    port: 0,
    credential,
    handle: {
      exportMemory: async () => ({ memories: [] }),
      turn: async (texto) => ({
        text: `eco:${texto}`,
        receipt: null,
        modelUsed: false,
        failed: false,
        latency: { coldStart: true, memoryMs: 1, contextMs: 2, modelMs: 3, totalMs: 6 },
      }),
    },
  });
  const port = server.address().port;
  try {
    const body = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: "127.0.0.1",
        port,
        method: "POST",
        path: "/conversar",
        headers: {
          host: `127.0.0.1:${port}`,
          authorization: `Bearer ${credential}`,
          "content-type": "application/json",
        },
      }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
      });
      req.on("error", reject);
      req.end(JSON.stringify({ texto: "hola" }));
    });
    assert.equal(body.latencia.coldStart, true);
    assert.equal(body.latencia.memoryMs, 1);
    assert.equal(body.latencia.contextMs, 2);
    assert.equal(body.latencia.modelMs, 3);
    assert.equal(typeof body.latencia.totalMs, "number");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
