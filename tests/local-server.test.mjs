import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openMemory } from "../src/memory-store.mjs";
import { memorySession } from "../src/session.mjs";
import { reply } from "../src/conversation.mjs";
import { readingFromRows } from "../src/founder-status.mjs";
import { startConversationServer } from "../src/local-server.mjs";

const credential = "ab".repeat(32);

function request({ port, method = "GET", path: pathname = "/conversar", headers = {}, body = "" }) {
  return new Promise((resolve, reject) => {
    const client = http.request({
      hostname: "127.0.0.1",
      port,
      method,
      path: pathname,
      headers
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks).toString("utf8")
      }));
    });
    client.on("error", reject);
    client.end(body);
  });
}

async function withServer(run) {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-server-"));
  const memory = await openMemory(dir);
  const session = memorySession();
  let turns = 0;
  const founder = {
    source: "unavailable",
    verified: false,
    title: "Sin verificar.",
    projects: {},
    history: [],
    disclaimer: "El registro no indica si el equipo está encendido ni si hay un proceso en ejecución."
  };
  const server = await startConversationServer({
    port: 0,
    credential,
    handle: {
      exportMemory: async () => memory.exportAll(),
      turn: (text) => {
        turns += 1;
        return reply({ text, memory, session, founder, financeText: null, chat: null });
      }
    }
  });
  const port = server.address().port;
  const auth = {
    host: `127.0.0.1:${port}`,
    authorization: `Bearer ${credential}`,
    "content-type": "application/json"
  };
  try {
    await run({ port, memory, auth, turns: () => turns });
  } finally {
    await memory.close();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("el cliente autorizado guarda y el servicio no escucha fuera de la máquina", async () => {
  assert.throws(() => startConversationServer({ host: "0.0.0.0", port: 0, credential, handle: {} }), /127\.0\.0\.1/);
  await withServer(async ({ port, memory, auth }) => {
    const saved = await request({
      port,
      method: "POST",
      headers: auth,
      body: JSON.stringify({ texto: "recuerda que prefiero entrenar los martes" })
    });
    const body = JSON.parse(saved.body);
    assert.equal(saved.status, 200);
    assert.equal(saved.headers["access-control-allow-origin"], undefined);
    assert.equal(body.modelo, false);
    assert.equal(body.recibo.estado, "confirmada");
    assert.equal(body.recibo.accion, "guardar");
    assert.equal(memory.list()[0].valor, "prefiero entrenar los martes");

    const reminder = await request({
      port,
      method: "POST",
      headers: auth,
      body: JSON.stringify({ texto: "avísame mañana" })
    });
    const denied = JSON.parse(reminder.body);
    assert.equal(denied.recibo.estado, "fallida");
    assert.match(denied.texto, /No he creado el aviso/);

    const exported = await request({ port, path: "/memoria", headers: auth });
    const data = JSON.parse(exported.body);
    assert.equal(exported.status, 200);
    assert.equal(data.memories[0].origen, "conversacion");
    assert.equal(data.memories.length, 1);
  });
});

test("sin credencial, con otro origen o con un tipo distinto no hay mutación", async () => {
  await withServer(async ({ port, memory, auth, turns }) => {
    const wrong = await request({
      port,
      method: "POST",
      headers: { ...auth, authorization: `Bearer ${"cd".repeat(32)}` },
      body: JSON.stringify({ texto: "recuerda que la credencial es distinta" })
    });
    assert.equal(wrong.status, 401);
    assert.equal(turns(), 0);

    const missing = await request({
      port,
      method: "POST",
      headers: { host: auth.host, "content-type": "application/json" },
      body: JSON.stringify({ texto: "recuerda que esto no debe guardarse" })
    });
    assert.equal(missing.status, 401);
    assert.equal(turns(), 0);

    const plain = await request({
      port,
      method: "POST",
      headers: { ...auth, "content-type": "text/plain" },
      body: JSON.stringify({ texto: "recuerda que tampoco esto" })
    });
    assert.equal(plain.status, 415);
    assert.equal(turns(), 0);

    const foreign = await request({
      port,
      method: "POST",
      headers: { ...auth, origin: "http://evil.example" },
      body: JSON.stringify({ texto: "recuerda que el origen es ajeno" })
    });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.headers["access-control-allow-origin"], undefined);

    const otherHost = await request({
      port,
      method: "POST",
      headers: { ...auth, host: "evil.example" },
      body: JSON.stringify({ texto: "recuerda que el host es ajeno" })
    });
    assert.equal(otherHost.status, 403);

    const pageOrigin = await request({
      port,
      method: "POST",
      headers: { ...auth, origin: "http://127.0.0.1:8793" },
      body: JSON.stringify({ texto: "recuerda que llega desde otra página" })
    });
    assert.equal(pageOrigin.status, 403);
    assert.equal(memory.list().length, 0);

    const health = await request({ port, path: "/salud", headers: { host: auth.host } });
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).ok, true);
  });
});

test("un estado no verificable se abstiene también por el servicio", async () => {
  await withServer(async ({ port, auth }) => {
    const response = await request({
      port,
      method: "POST",
      headers: auth,
      body: JSON.stringify({ texto: "estado de Founder" })
    });
    const body = JSON.parse(response.body);
    assert.equal(response.status, 200);
    assert.match(body.texto, /Sin verificar/);
    assert.equal(body.recibo, null);
  });
});

test("la lectura entregada por el observador no copia un archivo y una lectura mala no la sustituye", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-observador-"));
  const memory = await openMemory(dir);
  const session = memorySession();
  let status = null;
  const server = await startConversationServer({
    port: 0,
    credential,
    handle: {
      exportMemory: async () => memory.exportAll(),
      recentSession: async () => ({ mensajes: session.recent(8) }),
      acceptObserver(rows) {
        status = readingFromRows(rows);
        return { ok: true, fuente: status.source, frescura: status.freshness };
      },
      turn: (text) => reply({ text, memory, session, founder: status, chat: null })
    }
  });
  const port = server.address().port;
  const auth = {
    host: `127.0.0.1:${port}`,
    authorization: `Bearer ${credential}`,
    "content-type": "application/json"
  };
  try {
    const denied = await request({
      port,
      method: "POST",
      path: "/observador",
      headers: { host: auth.host, "content-type": "application/json" },
      body: JSON.stringify({ filas: [] })
    });
    assert.equal(denied.status, 401);
    const posted = await request({
      port,
      method: "POST",
      path: "/observador",
      headers: auth,
      body: JSON.stringify({
        filas: [{
          proyecto: "Founder",
          momento: "2026-12-17T16:00:00+01:00",
          estado: JSON.stringify(["Sin trabajo autorizado en el registro.", []])
        }]
      })
    });
    const accepted = JSON.parse(posted.body);
    assert.equal(posted.status, 200);
    assert.equal(accepted.fuente, "observer");
    assert.equal(Object.hasOwn(accepted, "title"), false);
    const asked = await request({
      port,
      method: "POST",
      headers: auth,
      body: JSON.stringify({ texto: "estado de Founder" })
    });
    assert.match(JSON.parse(asked.body).texto, /Sin trabajo autorizado en el registro/);
    assert.doesNotMatch(JSON.parse(asked.body).texto, /trabajo autorizado y en ejecución/);
    const rejected = await request({
      port,
      method: "POST",
      path: "/observador",
      headers: auth,
      body: JSON.stringify({ filas: [] })
    });
    assert.equal(rejected.status, 400);
    const still = await request({
      port,
      method: "POST",
      headers: auth,
      body: JSON.stringify({ texto: "estado de Founder" })
    });
    assert.match(JSON.parse(still.body).texto, /Sin trabajo autorizado en el registro/);
    const history = await request({ port, path: "/sesion", headers: auth });
    assert.equal(JSON.parse(history.body).mensajes.length, 4);
  } finally {
    await memory.close();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
