import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  DESIGN_SYSTEM_STATES,
  STATE_PRIORITY_ORDER,
  assertIronRule,
  createKortStateMachine
} from "../src/kort-identity/state-event-contract.mjs";
import { startConversationServer } from "../src/local-server.mjs";
import { listUnifiedCapabilities } from "../src/kort-unified-runtime.mjs";

test("los estados canónicos coinciden exactamente con DESIGN_SYSTEM v0.1", () => {
  assert.deepEqual([...DESIGN_SYSTEM_STATES], [
    "reposo",
    "atencion",
    "salida_casa",
    "escucha",
    "pensamiento",
    "conversacion",
    "revelacion",
    "ejecucion",
    "regreso",
    "silencio"
  ]);
  assert.deepEqual([...STATE_PRIORITY_ORDER], [
    "STOP",
    "permiso",
    "escucha",
    "ejecucion",
    "conversacion",
    "reposo"
  ]);
});

test("cada transición exige la regla de hierro y una señal real", () => {
  const machine = createKortStateMachine({ now: () => "2026-12-19T12:00:00.000Z" });
  const boot = machine.snapshot();
  assert.equal(boot.state, "reposo");
  assert.equal(boot.realSignal, true);
  assert.throws(() => machine.applySignal({ state: "escucha", realSignal: true }), /sourceEvent/);
  assert.throws(() => machine.applySignal({
    state: "escucha",
    sourceEvent: "timer",
    realSignal: true,
    timer: true,
    reason: "tick"
  }), /temporizador/);
  assert.throws(() => machine.applySignal({
    state: "escucha",
    sourceEvent: "fixture",
    origin: "fixture",
    signalProvenance: "simulado",
    realSignal: true,
    reason: "falso"
  }), /realSignal|procedencia|mock|fixture|simulación/);

  const listening = machine.applySignal({
    state: "escucha",
    sourceEvent: "mic_open",
    realSignal: true,
    reason: "usuario_abre_micro",
    canInterrupt: true
  });
  assert.equal(listening.state, "escucha");
  assert.equal(listening.priority, "escucha");
  assertIronRule(listening);

  const stopped = machine.applySignal({
    stop: true,
    sourceEvent: "stop_button",
    realSignal: true,
    reason: "parada_inmediata",
    canInterrupt: true
  });
  assert.equal(stopped.state, "silencio");
  assert.equal(stopped.priority, "STOP");
});

test("STOP gana a permiso, escucha, ejecucion, conversacion y reposo", () => {
  const machine = createKortStateMachine();
  machine.applySignal({
    state: "ejecucion",
    sourceEvent: "job_start",
    realSignal: true,
    reason: "trabajo_real",
    canInterrupt: true
  });
  const stopped = machine.applySignal({
    priority: "STOP",
    stop: true,
    sourceEvent: "stop_button",
    realSignal: true,
    reason: "stop",
    canInterrupt: true
  });
  assert.equal(stopped.state, "silencio");
});

test("reducedMotion y noMolestar se respetan sin inventar temporizadores", () => {
  const machine = createKortStateMachine({ reducedMotion: true, noMolestar: true });
  const snap = machine.snapshot();
  assert.equal(snap.motion.animate, false);
  assert.equal(snap.reducedMotion, true);
  const quiet = machine.applySignal({
    state: "atencion",
    sourceEvent: "presence",
    realSignal: true,
    reason: "aviso",
    canInterrupt: true
  });
  assert.equal(quiet.state, "reposo");
  assert.equal(quiet.noMolestar, true);
});

test("GET /estado-kort y SSE /eventos-estado no rompen /salud ni /conversar", async () => {
  const machine = createKortStateMachine();
  const credential = "aa".repeat(32);
  const server = await startConversationServer({
    port: 0,
    credential,
    handle: {
      exportMemory: async () => ({ memories: [] }),
      getKortState: async () => machine.snapshot(),
      subscribeKortState: (listener) => machine.subscribe(listener),
      listCapabilities: () => listUnifiedCapabilities(),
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

  function request({ method = "GET", path: pathname = "/", headers = {}, body = "" }) {
    return new Promise((resolve, reject) => {
      const client = http.request({ hostname: "127.0.0.1", port, method, path: pathname, headers, timeout: 5_000 }, (response) => {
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

  try {
    const health = await request({ path: "/salud", headers: { host: auth.host } });
    assert.equal(health.status, 200);

    const denied = await request({ path: "/estado-kort", headers: { host: auth.host } });
    assert.equal(denied.status, 401);

    const state = await request({ path: "/estado-kort", headers: auth });
    assert.equal(state.status, 200);
    const payload = JSON.parse(state.body);
    assert.equal(payload.state, "reposo");
    assert.equal(typeof payload.realSignal, "boolean");
    assert.ok(payload.signalProvenance);
    assert.ok(payload.origin);
    assert.ok(payload.sourceEvent);
    assert.ok(payload.timestamp);
    assert.ok(payload.priority);
    assert.ok(payload.reason);
    assert.equal(typeof payload.canInterrupt, "boolean");

    const sse = await new Promise((resolve, reject) => {
      const client = http.request({
        hostname: "127.0.0.1",
        port,
        method: "GET",
        path: "/eventos-estado",
        headers: auth,
        timeout: 5_000
      }, (response) => {
        let body = "";
        response.on("data", (chunk) => {
          body += chunk.toString("utf8");
          if (body.includes("data:")) {
            client.destroy();
            resolve({ status: response.statusCode, headers: response.headers, body });
          }
        });
      });
      client.on("timeout", () => {
        client.destroy();
        reject(new Error("SSE /eventos-estado no emitió el snapshot inicial"));
      });
      client.on("error", reject);
      client.end();
    });
    assert.equal(sse.status, 200);
    assert.match(String(sse.headers["content-type"]), /text\/event-stream/);
    assert.match(sse.body, /"signalProvenance":/);

    const talked = await request({
      method: "POST",
      path: "/conversar",
      headers: auth,
      body: JSON.stringify({ texto: "hola estados" })
    });
    assert.equal(talked.status, 200);
    assert.equal(JSON.parse(talked.body).texto, "eco:hola estados");

    const caps = await request({ path: "/capacidades", headers: auth });
    const inventory = JSON.parse(caps.body);
    assert.equal(inventory.llm.daily, "qwen3.5:4b");
    assert.equal(inventory.stateEvents.realSignalOnlyWhenProvenanceReal, true);
    assert.equal(inventory.stateEvents.signalProvenanceRequired, true);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
