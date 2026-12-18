import test from "node:test";
import assert from "node:assert/strict";
import {
  loadDesktopConfig,
  withModel,
  createCompanionController,
  resolveAlertLevel,
  computeInteractiveRegions,
  pointInRegions,
  createKortLoopbackClient,
  probeOllamaOrOffline,
  createSettingsStore,
  createPlaceholderVisualSpec,
} from "../apps/desktop-windows/lib/index.mjs";
import { createDesktopCompanion } from "../src/desktop-companion/index.mjs";

function monitorFixture() {
  return [
    {
      index: 0,
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      workArea: { x: 0, y: 0, width: 1920, height: 1000 },
    },
  ];
}

test("config: modelo sustituible solo por entorno", () => {
  const base = loadDesktopConfig({ KORT_DESKTOP_MODEL: "qwen2.5:7b" });
  assert.equal(base.model, "qwen2.5:7b");
  assert.equal(base.ollamaEndpoint, "http://127.0.0.1:11434");
  const swapped = withModel(base, "qwen3:latest");
  assert.equal(swapped.model, "qwen3:latest");
});

test("placeholder visual marcado provisional y desacoplado", () => {
  const spec = createPlaceholderVisualSpec();
  assert.equal(spec.provisional, true);
  assert.equal(spec.pendingHumanApproval, true);
  assert.match(spec.label, /PLACEHOLDER/);
});

test("regiones interactivas: punto dentro del avatar", () => {
  const regions = computeInteractiveRegions({ width: 360, height: 320 }, null);
  const avatar = regions.find((r) => r.id === "avatar");
  assert.ok(avatar);
  assert.equal(pointInRegions(avatar.x + 5, avatar.y + 5, regions), true);
  assert.equal(pointInRegions(0, 0, regions), false);
});

test("alertas progresivas: pensamiento permanece discreto", () => {
  assert.equal(resolveAlertLevel({ state: "pensamiento", pendingNotification: null }), "discreto");
  assert.equal(
    resolveAlertLevel({ state: "notificacion", pendingNotification: { priority: "critica" } }),
    "requiere_atencion",
  );
  assert.equal(
    resolveAlertLevel({ state: "reposo", pendingNotification: { priority: "normal" } }),
    "aviso",
  );
});

test("companion-controller: arrastre y regreso a casita independiente", () => {
  const c = createCompanionController({
    companionOptions: {
      monitors: monitorFixture(),
      homeAnchor: { monitorIndex: 0, corner: "bottom-right", marginPx: 16 },
    },
  });
  const home = { ...c.companion.position.getPosition() };
  c.onDragStart();
  c.onDragDelta(-200, -100);
  assert.equal(c.companion.position.isAtHome(), false);
  c.onDragEnd();
  c.returnHome();
  let ticks = 0;
  while (c.companion.getState() === "regreso" && ticks < 80) {
    c.tickMotion(40);
    ticks++;
  }
  assert.equal(c.companion.getState(), "reposo");
  assert.deepEqual(c.companion.position.getPosition(), home);
});

test("puente de bocadillos vía sendQuickReply (mock Kort)", async () => {
  const kortClient = {
    async conversar(texto) {
      assert.equal(texto, "hola");
      return { fallo: false, texto: "respuesta local", recibo: null, modelo: true };
    },
  };
  const ctrl = createCompanionController({
    companionOptions: { monitors: monitorFixture() },
    kortClient,
  });
  ctrl.companion.onUserAttention();
  const r = await ctrl.sendQuickReply("hola");
  assert.equal(r.ok, true);
  assert.equal(ctrl.companion.getState(), "conversacion");
  assert.match(ctrl.companion.bubbles.active().text, /respuesta local/);
});

test("avisos en pensamiento encolan y tryDisplayNextNotification respeta bloqueo", () => {
  const ctrl = createCompanionController({ companionOptions: { monitors: monitorFixture() } });
  ctrl.companion.transition("escucha", { force: true });
  ctrl.companion.transition("pensamiento", { force: true });
  ctrl.ingestHarnessEvent({ type: "receipt_fallida", payload: { accion: "aviso" } });
  assert.equal(ctrl.companion.notifications.size(), 1);
  const blocked = ctrl.tryDisplayNextNotification();
  assert.equal(blocked.displayed, false);
  ctrl.companion.transition("reposo", { force: true });
  const shown = ctrl.tryDisplayNextNotification(9_999_999);
  assert.equal(shown.displayed, true);
  assert.equal(ctrl.companion.getState(), "notificacion");
});

test("persistencia homeAnchor en almacén en memoria", async () => {
  const store = createSettingsStore();
  await store.setHomeAnchor({ corner: "top-left", marginPx: 12, monitorIndex: 0 });
  const anchor = await store.getHomeAnchor({ corner: "bottom-right", marginPx: 16, monitorIndex: 0 });
  assert.equal(anchor.corner, "top-left");
  assert.equal(anchor.marginPx, 12);
});

test("cliente loopback conversar con mock HTTP", async () => {
  const calls = [];
  const client = createKortLoopbackClient({
    baseUrl: "http://127.0.0.1:8794",
    credential: "a".repeat(64),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ fallo: false, texto: "ok", recibo: null, modelo: true }),
      };
    },
  });
  const turn = await client.conversar("ping");
  assert.equal(turn.texto, "ok");
  assert.match(calls[0].url, /\/conversar$/);
  assert.match(calls[0].init.headers.authorization, /Bearer/);
});

test("Ollama: swap de modelo y fallback offline", async () => {
  const config = loadDesktopConfig({ KORT_DESKTOP_MODEL: "qwen3.5:4b" });
  const offline = await probeOllamaOrOffline(config, async () => {
    throw new Error("connection refused");
  });
  assert.equal(offline.online, false);
  assert.ok(offline.userMessage);
  assert.match(offline.userMessage, /sin modelo local/i);

  const online = await probeOllamaOrOffline(config, async (url) => {
    if (url.endsWith("/api/tags")) {
      return {
        ok: true,
        json: async () => ({ models: [{ name: "qwen3.5:4b", digest: "abc" }] }),
      };
    }
    throw new Error("unexpected");
  });
  assert.equal(online.online, true);
  assert.equal(online.provider.model, "qwen3.5:4b");
});

test("sendQuickReply sin cliente Kort degrada con mensaje claro", async () => {
  const ctrl = createCompanionController({ companionOptions: { monitors: monitorFixture() } });
  const r = await ctrl.sendQuickReply("hola");
  assert.equal(r.ok, true);
  assert.equal(r.offline, true);
  assert.match(r.texto, /servicio de conversación local/i);
});

test("integración: ingestHarnessEvent + alertLevel en vista", () => {
  const ctrl = createCompanionController({
    companionOptions: { monitors: monitorFixture(), notifications: { minIntervalMs: 0 } },
  });
  const r = ctrl.ingestHarnessEvent({ type: "receipt_fallida", payload: { accion: "aviso" } }, 1_000);
  assert.equal(r.displayed, true);
  const view = ctrl.getView();
  assert.equal(view.state, "notificacion");
  assert.ok(["aviso", "requiere_atencion"].includes(view.alertLevel));
  assert.equal(createDesktopCompanion().visualIdentityStatus, "PENDING_HUMAN_APPROVAL");
});