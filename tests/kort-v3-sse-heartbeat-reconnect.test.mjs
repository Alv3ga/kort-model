import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startConversationServer } from "../src/local-server.mjs";
import { createKortStateMachine } from "../src/kort-identity/state-event-contract.mjs";
import { createKortStateStream } from "../apps/desktop-windows/lib/kort-state-stream.mjs";
import { createSseParser } from "../apps/desktop-windows/lib/kort-state-sse-parser.mjs";
import { createStateEventGate, normalizeState } from "../apps/desktop-windows/lib/kort-visual-contract.mjs";

const event = (state, extra = {}) => ({
  state,
  sourceEvent: extra.sourceEvent ?? "runtime_simulado",
  origin: extra.origin ?? "runtime_simulado",
  signalProvenance: extra.signalProvenance ?? "simulado",
  timestamp: extra.timestamp ?? "2026-12-20T08:00:00.000Z",
  realSignal: false,
  priority: state === "silencio" ? "STOP" : "reposo",
  reason: "fixture",
  canInterrupt: true,
  reducedMotion: false,
  noMolestar: false,
  motion: { reducedMotion: false, noMolestar: false, animate: true, interruptAllowed: true },
  ...extra,
});

const until = async (fn, timeout = 3000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("bounded wait timeout");
};

test("heartbeat SSE emite comentario ping y nunca event estado", async () => {
  const machine = createKortStateMachine();
  const credential = "aa".repeat(32);
  const server = await startConversationServer({
    port: 0,
    credential,
    heartbeatIntervalMs: 40,
    handle: {
      exportMemory: async () => ({ memories: [] }),
      getKortState: async () => machine.snapshot(),
      subscribeKortState: (listener) => machine.subscribe(listener),
      turn: async (texto) => ({ text: texto, receipt: null, modelUsed: false, failed: false }),
    },
  });
  const port = server.address().port;
  const chunks = [];
  const client = http.request({
    hostname: "127.0.0.1",
    port,
    path: "/eventos-estado",
    headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${credential}` },
  }, (response) => {
    response.on("data", (chunk) => chunks.push(chunk.toString("utf8")));
  });
  client.end();
  try {
    await until(() => chunks.join("").includes(": ping "));
    const body = chunks.join("");
    assert.match(body, /: ping \d{4}-\d{2}-\d{2}T/);
    const pingBlocks = body.split("\n\n").filter((block) => block.startsWith(": ping "));
    assert.ok(pingBlocks.length >= 1);
    for (const block of pingBlocks) {
      assert.equal(block.includes("event: estado"), false);
      assert.equal(block.includes("data:"), false);
    }
    assert.match(body, /"emittedAt":/);
    assert.match(body, /"seq":/);
  } finally {
    client.destroy();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("parser trata : ping como actividad y no como estado", () => {
  const states = [];
  const activity = [];
  const parser = createSseParser((s) => states.push(s.state), {
    onActivity: (info) => activity.push(info.kind),
  });
  parser.push(": ping 2026-12-20T08:00:00.000Z\n\n");
  parser.push(`event: estado\ndata: ${JSON.stringify(event("escucha", { seq: 2 }))}\n\n`);
  assert.deepEqual(states, ["escucha"]);
  assert.ok(activity.includes("comment"));
});

test("gate descarta duplicados, fuera de orden y snapshots antiguos", () => {
  const gate = createStateEventGate();
  const first = normalizeState(event("reposo", { seq: 1, timestamp: "2026-12-20T08:00:00.000Z" }));
  const second = normalizeState(event("escucha", { seq: 2, timestamp: "2026-12-20T08:00:01.000Z" }));
  const dup = normalizeState(event("escucha", { seq: 2, timestamp: "2026-12-20T08:00:01.000Z" }));
  const older = normalizeState(event("reposo", { seq: 1, timestamp: "2026-12-20T08:00:00.000Z" }));
  assert.equal(gate.accept(first).accepted, true);
  assert.equal(gate.accept(second).accepted, true);
  assert.equal(gate.accept(dup).reason, "duplicate");
  assert.equal(gate.accept(older).reason, "out_of_order");
  gate.resetForReconnect();
  const canonical = normalizeState(event("escucha", { seq: 2, timestamp: "2026-12-20T08:00:01.000Z" }));
  assert.equal(gate.accept(canonical).reason, "canonical");
});

test("desconexión silenciosa congela el último frame y reconecta con snapshot canónico", async () => {
  let credential = "a".repeat(64);
  let holdOpen = true;
  const streams = new Set();
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${credential}`) {
      res.writeHead(401);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    streams.add(res);
    res.on("close", () => streams.delete(res));
    res.write(`event: estado\ndata: ${JSON.stringify(event("escucha", { seq: 4 }))}\n\n`);
    if (!holdOpen) res.end();
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const views = [];
  const stream = createKortStateStream({
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    readCredential: async () => credential,
    onUpdate: (view) => views.push(view),
    retryMs: 20,
    silenceTimeoutMs: 80,
    firstEventMs: 500,
    backoffCapMs: 40,
    backoffJitterRatio: 0,
    random: () => 0.5,
  });
  try {
    stream.start();
    await until(() => stream.getView().connection === "connected");
    assert.equal(stream.getView().state.state, "escucha");
    holdOpen = true;
    await until(() => stream.getView().connection === "disconnected", 1500);
    assert.equal(stream.getView().state.state, "escucha");
    assert.equal(views.some((v) => v.state?.state === "reposo" && v.connection === "disconnected"), false);
    await until(() => stream.getView().connection === "connected", 1500);
    assert.equal(stream.getView().state.state, "escucha");
  } finally {
    stream.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("el heartbeat no dispara animación ni cambia el estado canónico", async () => {
  const states = [];
  const parser = createSseParser((s) => states.push(s));
  parser.push(": ping 2026-12-20T09:00:00.000Z\n\n");
  parser.push(": ping 2026-12-20T09:00:15.000Z\n\n");
  assert.equal(states.length, 0);
});
