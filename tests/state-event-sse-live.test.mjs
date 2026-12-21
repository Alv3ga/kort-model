import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { DESIGN_SYSTEM_STATES } from "../src/kort-identity/state-event-contract.mjs";
import { createKortRuntimeActions } from "../src/kort-runtime-actions.mjs";
import { startConversationServer } from "../src/local-server.mjs";

function request({ port, method = "GET", path: pathname = "/", headers = {}, body = "" }) {
  return new Promise((resolve, reject) => {
    const client = http.request({
      hostname: "127.0.0.1",
      port,
      method,
      path: pathname,
      headers,
      timeout: 5_000
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks).toString("utf8")
      }));
    });
    client.on("timeout", () => {
      client.destroy();
      reject(new Error(`timeout ${method} ${pathname}`));
    });
    client.on("error", reject);
    client.end(body);
  });
}

function parseSseEvents(buffer) {
  const events = [];
  for (const block of buffer.split("\n\n")) {
    const dataLine = block.split("\n").find((line) => line.startsWith("data:"));
    if (!dataLine) continue;
    events.push(JSON.parse(dataLine.slice(5).trim()));
  }
  return events;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("HTTP/SSE real en 127.0.0.1 recorre los 10 estados, barge-in, STOP, permiso, error y silencio", async () => {
  const runtime = createKortRuntimeActions({ ttsHoldMs: 1_500 });
  const credential = "bb".repeat(32);
  const server = await startConversationServer({
    port: 0,
    credential,
    handle: {
      exportMemory: async () => ({ memories: [] }),
      getKortState: async () => runtime.snapshot(),
      subscribeKortState: (listener) => runtime.subscribe(listener),
      applyKortAction: async (payload) => runtime.runAction(payload.accion, payload),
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

  const sseChunks = [];
  const sseReady = deferred();
  const sseClient = http.request({
    hostname: "127.0.0.1",
    port,
    method: "GET",
    path: "/eventos-estado",
    headers: auth
  }, (response) => {
    try {
      assert.equal(response.statusCode, 200);
      assert.match(String(response.headers["content-type"]), /text\/event-stream/);
    } catch (error) {
      sseReady.reject(error);
      return;
    }
    response.on("data", (chunk) => {
      sseChunks.push(chunk.toString("utf8"));
      sseReady.resolve();
    });
  });
  sseClient.on("error", (error) => sseReady.reject(error));
  sseClient.end();

  async function act(accion, extra = {}) {
    const response = await request({
      port,
      method: "POST",
      path: "/accion-kort",
      headers: auth,
      body: JSON.stringify({ accion, ...extra })
    });
    assert.equal(response.status, 200, `${accion}: ${response.body}`);
    const payload = JSON.parse(response.body);
    assert.equal(payload.ok, true, accion);
    const state = await request({ port, path: "/estado-kort", headers: auth });
    assert.equal(state.status, 200);
    return JSON.parse(state.body);
  }

  try {
    let sseWaitTimer;
    try {
      await Promise.race([
        sseReady.promise,
        new Promise((_, reject) => {
          sseWaitTimer = setTimeout(() => reject(new Error("SSE no emitió el snapshot inicial")), 5_000);
        })
      ]);
    } finally {
      clearTimeout(sseWaitTimer);
    }

    const boot = JSON.parse((await request({ port, path: "/estado-kort", headers: auth })).body);
    assert.equal(boot.state, "reposo");
    assert.equal(boot.realSignal, false);
    assert.equal(boot.signalProvenance, "simulado");

    const seen = new Set(["reposo"]);

    const left = await act("salida_casa");
    assert.equal(left.state, "salida_casa");
    seen.add(left.state);

    const permission = await act("permiso_pendiente", { permisoId: "permiso-live-1" });
    assert.equal(permission.state, "atencion");
    assert.equal(permission.priority, "permiso");
    assert.ok(permission.pendingPermission);
    seen.add(permission.state);

    const listening = await act("voz_ptt");
    assert.equal(listening.state, "escucha");
    assert.equal(listening.micActive, true);
    seen.add(listening.state);

    const thinking = await act("voz_pensar");
    assert.equal(thinking.state, "pensamiento");
    assert.equal(thinking.micActive, false);
    seen.add(thinking.state);

    const talking = await act("voz_hablar");
    assert.equal(talking.state, "conversacion");
    seen.add(talking.state);

    const barged = await act("barge_in");
    assert.equal(barged.state, "escucha");
    seen.add(barged.state);

    const stopped = await act("stop");
    assert.equal(stopped.state, "silencio");
    assert.equal(stopped.priority, "STOP");
    seen.add(stopped.state);

    const recovered = await act("recuperacion");
    assert.equal(recovered.state, "reposo");

    const pendingAgain = await act("permiso_pendiente", { permisoId: "permiso-live-2" });
    assert.equal(pendingAgain.state, "atencion");
    const granted = await act("permiso_concedido");
    assert.equal(granted.state, "ejecucion");
    seen.add(granted.state);

    const guided = await act("uia_guia");
    assert.equal(guided.state, "ejecucion");

    const revealed = await act("revelacion");
    assert.equal(revealed.state, "revelacion");
    seen.add(revealed.state);

    const returning = await act("regreso");
    assert.equal(returning.state, "regreso");
    seen.add(returning.state);

    await act("recuperacion");
    const failed = await act("error", { message: "fallo_sintetico_live" });
    assert.equal(failed.state, "pensamiento");
    assert.equal(failed.lastError.message, "fallo_sintetico_live");
    const afterError = await act("recuperacion");
    assert.equal(afterError.state, "reposo");
    assert.equal(afterError.lastError, null);

    const silent = await act("silencio");
    assert.equal(silent.state, "silencio");
    seen.add(silent.state);

    for (const state of DESIGN_SYSTEM_STATES) {
      assert.equal(seen.has(state), true, `faltó el estado ${state}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
    const sseEvents = parseSseEvents(sseChunks.join(""));
    assert.ok(sseEvents.length >= 10, "SSE debe emitir las transiciones reales");
    for (const event of sseEvents) {
      assert.equal(event.realSignal, false);
      assert.equal(event.signalProvenance, "simulado");
      assert.ok(event.sourceEvent);
      assert.ok(event.timestamp);
      assert.ok(DESIGN_SYSTEM_STATES.includes(event.state));
    }
    const sseStates = new Set(sseEvents.map((event) => event.state));
    for (const state of DESIGN_SYSTEM_STATES) {
      assert.equal(sseStates.has(state), true, `SSE no emitió ${state}`);
    }

    const health = await request({ port, path: "/salud", headers: { host: auth.host } });
    assert.equal(health.status, 200);
  } finally {
    sseClient.destroy();
    runtime.overlay.destroy();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
