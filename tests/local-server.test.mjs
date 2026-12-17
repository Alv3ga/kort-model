import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openMemory } from "../src/memory-store.mjs";
import { memorySession } from "../src/session.mjs";
import { reply } from "../src/conversation.mjs";
import { startConversationServer } from "../src/local-server.mjs";

async function withServer(run) {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-server-"));
  const memory = await openMemory(dir);
  const session = memorySession();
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
    handle: {
      exportMemory: async () => memory.exportAll(),
      turn: (text) => reply({ text, memory, session, founder, financeText: null, chat: null })
    }
  });
  const port = server.address().port;
  try {
    await run({ port, memory });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("el servicio de loopback guarda con recibo y no escucha fuera de la máquina", async () => {
  assert.throws(() => startConversationServer({ host: "0.0.0.0", port: 0, handle: {} }), /127\.0\.0\.1/);
  await withServer(async ({ port, memory }) => {
    const saved = await fetch(`http://127.0.0.1:${port}/conversar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ texto: "recuerda que prefiero entrenar los martes" })
    });
    const body = await saved.json();
    assert.equal(saved.status, 200);
    assert.equal(body.modelo, false);
    assert.equal(body.recibo.estado, "confirmada");
    assert.equal(body.recibo.accion, "guardar");
    assert.equal(memory.list()[0].valor, "prefiero entrenar los martes");

    const reminder = await fetch(`http://127.0.0.1:${port}/conversar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ texto: "avísame mañana" })
    });
    const denied = await reminder.json();
    assert.equal(denied.recibo.estado, "fallida");
    assert.match(denied.texto, /No he creado el aviso/);

    const exported = await (await fetch(`http://127.0.0.1:${port}/memoria`)).json();
    assert.equal(exported.memories[0].origen, "conversacion");
    assert.equal(exported.memories.length, 1);
  });
});

test("un estado no verificable se abstiene también por el servicio", async () => {
  await withServer(async ({ port }) => {
    const response = await fetch(`http://127.0.0.1:${port}/conversar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ texto: "estado de Founder" })
    });
    const body = await response.json();
    assert.match(body.texto, /Sin verificar/);
    assert.equal(body.recibo, null);
  });
});
