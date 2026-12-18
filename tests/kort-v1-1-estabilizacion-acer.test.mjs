import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createStubProvider, providerChat } from "../src/model-provider.mjs";
import { openMemory, MEMORY_PURGE_REDACTED } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";
import { reply } from "../src/conversation.mjs";
import { createCompanionController, loadDesktopConfig } from "../apps/desktop-windows/lib/index.mjs";
import {
  computeInteractiveRegions,
  pointInRegions,
  bubbleAndQuickFormSeparated,
} from "../apps/desktop-windows/lib/placeholder-visual.mjs";
import { WINDOW_UI_RECTS } from "../apps/desktop-windows/lib/window-geometry.mjs";
import { kortServeArgsForOllama } from "../apps/desktop-windows/lib/ollama-runtime.mjs";
import { resolveKortHome, probeKortSalud, waitForKortLoopbackReady } from "../apps/desktop-windows/lib/kort-home.mjs";
import { startConversationServer } from "../src/local-server.mjs";
import { ensureCredential } from "../src/durable-file.mjs";
import { createUnifiedAcerBridge } from "../src/unified-acer-bridge.mjs";
import { createDesktopCompanion } from "../src/desktop-companion/index.mjs";
import { routeVoiceTranscript } from "../src/voice-contract/founder-integration.mjs";
import { createProactivityEngine } from "../src/personal-assistant/proactivity/engine.mjs";
import { bundleFromRows } from "../src/founder-status.mjs";
import { parseBenchmarkArgv, vramBudgetRecommendation } from "../scripts/benchmark-ollama-acer.mjs";

const SECRET_PHRASE = "preferencia-herramienta-identidad-demo-acer";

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

test("click-through: coordenadas de ventana en avatar, quick-form y bubble", () => {
  const regions = computeInteractiveRegions({ width: 360, height: 320 }, null);
  const avatar = regions.find((r) => r.id === "avatar");
  const bubble = regions.find((r) => r.id === "bubble");
  const quick = regions.find((r) => r.id === "quick-input");
  assert.ok(avatar && bubble && quick);
  assert.equal(pointInRegions(avatar.x + 10, avatar.y + 10, regions), true);
  assert.equal(pointInRegions(bubble.x + 20, bubble.y + 40, regions), true);
  assert.equal(pointInRegions(quick.x + 30, quick.y + 10, regions), true);
  assert.equal(pointInRegions(0, 0, regions), false);
  const ptt = regions.find((r) => r.id === "ptt");
  assert.ok(ptt);
  assert.equal(pointInRegions(ptt.x + 4, ptt.y + 4, regions), true);
});

test("geometría UI: bocadillo no solapa quick-form", () => {
  assert.equal(bubbleAndQuickFormSeparated(WINDOW_UI_RECTS), true);
  assert.ok(WINDOW_UI_RECTS.bubble.y + WINDOW_UI_RECTS.bubble.height <= WINDOW_UI_RECTS.quickForm.y);
});

test("KORT_HOME: kortServeArgs incluye --home y el servidor usa el perfil", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "kort-home-env-"));
  const config = loadDesktopConfig({});
  const args = kortServeArgsForOllama(config, true, { KORT_HOME: home });
  assert.ok(args.includes("--home"));
  assert.equal(args[args.indexOf("--home") + 1], path.resolve(home));
  assert.equal(resolveKortHome({ KORT_HOME: home }), path.resolve(home));
  const credential = await ensureCredential(home);
  const server = await startConversationServer({
    port: 0,
    credential,
    handle: {
      exportMemory: async () => ({ version: 1, memories: [], receipts: [] }),
      turn: async () => ({ text: "ok", failed: false }),
    },
  });
  const listenPort = server.address().port;
  const baseUrl = `http://127.0.0.1:${listenPort}`;
  const ready = await waitForKortLoopbackReady({
    baseUrl,
    homeDir: home,
    maxMs: 8_000,
  });
  assert.equal(ready.ok, true);
  assert.equal(await probeKortSalud(baseUrl), true);
  await new Promise((r) => server.close(r));
});

test("purga de datos de aplicación elimina restos exportables del recuerdo", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-purge-"));
  const memory = await openMemory(dir);
  const saved = await memory.remember("dato sensible ficticio xyz-acer");
  const purged = await memory.purgeData(saved.memory.id);
  assert.equal(purged.receipt.estado, "confirmada");
  assert.equal(purged.receipt.accion, "purga_datos_aplicacion");
  const exported = memory.exportAll();
  const blob = JSON.stringify(exported);
  assert.doesNotMatch(blob, /dato sensible ficticio/);
  assert.equal(exported.memories[0].valor, MEMORY_PURGE_REDACTED);
  assert.equal(exported.memories[0].estado, "purga_aplicacion");
  await memory.close();
  const again = await openMemory(dir);
  const reexported = again.exportAll();
  assert.doesNotMatch(JSON.stringify(reexported), /dato sensible ficticio/);
  await again.close();
});

test("cambio de modelo conserva memoria, recibos y modos del asistente personal", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-model-swap-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const founder = bundleFromRows([]);
  const qwen = providerChat(createStubProvider({ id: "ollama:qwen3.5:4b", text: "stub-qwen" }));
  const gemma = providerChat(createStubProvider({ id: "ollama:gemma3:4b", text: "stub-gemma" }));

  await reply({
    text: `recuerda que ${SECRET_PHRASE}`,
    memory,
    session,
    founder,
    chat: qwen,
  });
  const listedQwen = await reply({
    text: "enséñame lo que has guardado",
    memory,
    session,
    founder,
    chat: qwen,
  });
  assert.match(listedQwen.text, new RegExp(SECRET_PHRASE));

  const listedGemma = await reply({
    text: "enséñame lo que has guardado",
    memory,
    session,
    founder,
    chat: gemma,
  });
  assert.match(listedGemma.text, new RegExp(SECRET_PHRASE));

  await memory.close();
  await session.close();
  const memory2 = await openMemory(dir);
  const session2 = await openSession(dir);
  const qwen8 = providerChat(createStubProvider({ id: "ollama:qwen3:8b", text: "stub-8b" }));
  const listed8b = await reply({
    text: "enséñame lo que has guardado",
    memory: memory2,
    session: session2,
    founder,
    chat: qwen8,
  });
  assert.match(listed8b.text, new RegExp(SECRET_PHRASE));
  assert.equal(createDesktopCompanion().visualIdentityStatus, "PENDING_HUMAN_APPROVAL");
  const receipts = memory2.exportAll().receipts.filter((r) => r.estado === "confirmada");
  assert.ok(receipts.length >= 1);
  await memory2.close();
  await session2.close();
});

test("alerta roja no se activa al arrancar sin fixtures demo explícitos", async () => {
  const bridge = await createUnifiedAcerBridge({ allowSyntheticFixtureAlerts: false });
  const ctrl = createCompanionController({
    companionOptions: { monitors: monitorFixture() },
    unifiedBridge: bridge,
  });
  await ctrl.refreshPersonalAlerts();
  const view = ctrl.getView();
  assert.equal(view.alertLevel, "discreto");
  assert.equal(view.notificationQueueSize, 0);
});

test("routeVoiceTranscript reutiliza engine vivo para modos", () => {
  const status = bundleFromRows([]);
  const engine = createProactivityEngine({ mode: "available" });
  const routed = routeVoiceTranscript("modo concentración", status, { engine });
  assert.equal(routed.kind, "operating_mode");
  assert.equal(engine.getMode(), "focus");
});

test("benchmark: --model alias y gemma3:4b no es marginal en 8 GB", () => {
  const parsed = parseBenchmarkArgv(["node", "bench.mjs", "--model", "qwen3.5:4b"]);
  assert.deepEqual(parsed.models, ["qwen3.5:4b"]);
  const budget = vramBudgetRecommendation([{ model: "gemma3:4b" }, { model: "qwen3:30b" }]);
  assert.ok(budget.recommendedModels.includes("gemma3:4b"));
  assert.ok(budget.marginalOn8Gb.includes("qwen3:30b"));
});

test("config desktop: visibilidad diaria por defecto (alwaysOnTop + taskbar)", () => {
  const cfg = loadDesktopConfig({});
  assert.equal(cfg.alwaysOnTop, true);
  assert.equal(cfg.skipTaskbar, false);
  assert.equal(cfg.visualIdentityStatus, "PENDING_HUMAN_APPROVAL");
});