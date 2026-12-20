import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createKortRuntimeActions } from "../src/kort-runtime-actions.mjs";
import { startConversationServer } from "../src/local-server.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

test("cuatro idiomas cubren los 10 estados visuales del contrato", async () => {
  const app = await readFile(path.join(REPO, "apps/desktop-windows/renderer/app.js"), "utf8");
  for (const lang of ["es", "en", "fr", "nl"]) {
    assert.match(app, new RegExp(`${lang}:\\s*\\[`));
  }
  for (const label of ["En casa", "At home", "À la maison", "Thuis", "Sin conexión", "Offline", "Hors ligne"]) {
    assert.equal(app.includes(label), true, `falta etiqueta ${label}`);
  }
  const ids = ["reposo", "atencion", "salida_casa", "escucha", "pensamiento", "conversacion", "revelacion", "ejecucion", "regreso", "silencio"];
  for (const state of ids) {
    assert.equal(app.includes(`"${state}"`), true, `falta estado ${state}`);
  }
});

test("STOP tardío no reanima: conversar, revelacion y regreso quedan bloqueados hasta recuperación explícita", async () => {
  const runtime = createKortRuntimeActions({ ttsHoldMs: 20 });
  try {
    await runtime.runAction("stop", { reason: "guard_stop" });
    assert.equal(runtime.snapshot().state, "silencio");
    assert.equal(runtime.snapshot().canInterrupt, false);

    await assert.rejects(() => runtime.runAction("conversar"), /STOP activo/);
    await assert.rejects(() => runtime.runAction("revelacion"), /STOP activo/);
    await assert.rejects(() => runtime.runAction("regreso"), /STOP activo/);
    assert.equal(runtime.snapshot().state, "silencio");

    const recovered = await runtime.runAction("recuperacion");
    assert.equal(recovered.estado.state, "reposo");
    const talked = await runtime.runAction("conversar");
    assert.equal(talked.estado.state, "conversacion");
  } finally {
    runtime.overlay.destroy();
  }
});

test("STOP HTTP no espera la cola exclusive de /conversar y un turno tardío no reanima", async () => {
  const runtime = createKortRuntimeActions({ ttsHoldMs: 20 });
  const credential = "dd".repeat(32);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const server = await startConversationServer({
    port: 0,
    credential,
    handle: {
      exportMemory: async () => ({ memories: [] }),
      getKortState: async () => runtime.snapshot(),
      subscribeKortState: (listener) => runtime.subscribe(listener),
      applyKortAction: async (payload) => runtime.runAction(payload.accion, payload),
      turn: async (texto) => {
        await runtime.runAction("conversar", {
          sourceEvent: "http_conversar_start",
          sourceEventDone: "http_conversar_think"
        });
        await gate;
        const snap = runtime.snapshot();
        if (!(snap.state === "silencio" && snap.canInterrupt === false)) {
          await runtime.runAction("revelacion", { sourceEvent: "http_conversar" });
        }
        return { text: `eco:${texto}`, receipt: null, modelUsed: false, failed: false };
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
    const turnP = request({
      port,
      method: "POST",
      path: "/conversar",
      headers: auth,
      body: JSON.stringify({ texto: "turno lento" })
    });
    const started = Date.now();
    while (runtime.snapshot().state !== "conversacion" && Date.now() - started < 1000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(runtime.snapshot().state, "conversacion");

    const stopStarted = Date.now();
    const stopped = await request({
      port,
      method: "POST",
      path: "/accion-kort",
      headers: auth,
      body: JSON.stringify({ accion: "stop", reason: "fuera_de_cola" })
    });
    const stopMs = Date.now() - stopStarted;
    assert.equal(stopped.status, 200);
    assert.equal(JSON.parse(stopped.body).estado.state, "silencio");
    assert.equal(runtime.snapshot().state, "silencio");
    assert.ok(stopMs < 200, `STOP esperó ${stopMs} ms detrás de /conversar`);

    release();
    const talked = await turnP;
    assert.equal(talked.status, 200);
    assert.equal(runtime.snapshot().state, "silencio");

    const late = await request({
      port,
      method: "POST",
      path: "/accion-kort",
      headers: auth,
      body: JSON.stringify({ accion: "conversar" })
    });
    assert.equal(late.status, 409);
    assert.equal(JSON.parse(late.body).codigo, "STOP_ACTIVE");
    assert.equal(runtime.snapshot().state, "silencio");
  } finally {
    release();
    runtime.overlay.destroy();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
