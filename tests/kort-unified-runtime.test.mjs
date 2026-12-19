import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import {
  UNIFIED_RUNTIME_ID,
  UNIFIED_SUBSYSTEMS,
  bootUnifiedRuntime,
  listUnifiedCapabilities
} from "../src/kort-unified-runtime.mjs";
import { FRENTE_I_PRESENCE_CAPABILITIES } from "../src/kort-presence.mjs";
import { WINDOWS_COMPANION_STATES } from "../src/kort-runtime-states.mjs";
import { startConversationServer } from "../src/local-server.mjs";
import { DEFAULT_LOCAL_VOICE_PRIVACY } from "../src/voice/index.mjs";

function request({ port, method = "GET", path: pathname = "/", headers = {}, body = "" }) {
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
        body: Buffer.concat(chunks).toString("utf8")
      }));
    });
    client.on("error", reject);
    client.end(body);
  });
}

test("inventario unificado declara los 7 subsistemas activos", async () => {
  const inventory = await listUnifiedCapabilities();
  assert.equal(inventory.runtime, UNIFIED_RUNTIME_ID);
  assert.equal(inventory.readOnly, true);
  assert.equal(inventory.host, "127.0.0.1");
  assert.equal(inventory.activeCount, UNIFIED_SUBSYSTEMS.length);
  assert.equal(inventory.subsystems.length, 7);
  assert.deepEqual(inventory.identity.presenceCapabilities, [...FRENTE_I_PRESENCE_CAPABILITIES]);
  assert.equal(inventory.identity.presenceCapabilities.length, 9);
  assert.equal(inventory.voice.localOnly, true);
  assert.equal(DEFAULT_LOCAL_VOICE_PRIVACY.localOnly, true);
  assert.equal(inventory.privacy.forensicDestruction, false);
  assert.ok(WINDOWS_COMPANION_STATES.includes("ejecucion"));
  for (const subsystem of inventory.subsystems) {
    assert.equal(subsystem.active, true, subsystem.id);
  }
});

test("un único proceso arranca y verifica todos los subsistemas sin colisiones", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "kort-unified-"));
  const runtime = await bootUnifiedRuntime({
    home,
    sealKey: randomBytes(32)
  });
  try {
    assert.equal(runtime.id, UNIFIED_RUNTIME_ID);
    assert.equal(runtime.checks.identidad.ok, true);
    assert.equal(runtime.checks.identidad.capabilities, 9);
    assert.equal(runtime.checks.memoria_privacidad.sealed, true);
    assert.equal(runtime.checks.memoria_privacidad.forensicDestruction, false);
    assert.equal(runtime.checks.longitudinal.ok, true);
    assert.ok(runtime.checks.longitudinal.extracted >= 1);
    assert.equal(runtime.checks.proactividad.externalBlocked, true);
    assert.equal(runtime.checks.voz_multimodal.localOnly, true);
    assert.equal(runtime.checks.wealthos.loopback, true);
    assert.equal(runtime.checks.device_sync.replicated, true);
    const live = await runtime.listCapabilities();
    assert.equal(live.activeCount, 7);
  } finally {
    await runtime.close();
  }
});

test("GET /capacidades es de solo lectura y no rompe /salud ni /conversar", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "kort-unified-http-"));
  const runtime = await bootUnifiedRuntime({
    home,
    sealKey: randomBytes(32)
  });
  const credential = "ef".repeat(32);
  const server = await startConversationServer({
    port: 0,
    credential,
    handle: {
      exportMemory: async () => ({ memories: [] }),
      listCapabilities: () => runtime.listCapabilities(),
      turn: async (texto) => ({
        text: `eco:${texto}`,
        receipt: null,
        modelUsed: false,
        failed: false
      })
    }
  });
  const port = server.address().port;
  const auth = {
    host: `127.0.0.1:${port}`,
    authorization: `Bearer ${credential}`,
    "content-type": "application/json"
  };
  try {
    const health = await request({ port, path: "/salud", headers: { host: auth.host } });
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).ok, true);

    const denied = await request({
      port,
      path: "/capacidades",
      headers: { host: auth.host }
    });
    assert.equal(denied.status, 401);

    const listed = await request({ port, path: "/capacidades", headers: auth });
    assert.equal(listed.status, 200);
    const inventory = JSON.parse(listed.body);
    assert.equal(inventory.readOnly, true);
    assert.equal(inventory.activeCount, 7);
    assert.equal(inventory.subsystems.every((item) => item.active), true);

    const talked = await request({
      port,
      method: "POST",
      path: "/conversar",
      headers: auth,
      body: JSON.stringify({ texto: "hola runtime unificado" })
    });
    assert.equal(talked.status, 200);
    assert.equal(JSON.parse(talked.body).texto, "eco:hola runtime unificado");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await runtime.close();
  }
});
