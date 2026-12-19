import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCompanionController } from "../apps/desktop-windows/lib/companion-controller.mjs";
import { motionState, MOTIONS } from "../apps/desktop-windows/renderer/kort-motion.mjs";
import { createKortiaFinanceBridge } from "../src/mission/kortia-finance-bridge.mjs";
import { startWealthOsStubServer } from "../src/mission/wealthos-stub-server.mjs";
import { DAILY_FALLBACK_MODEL, DAILY_PRIMARY_MODEL } from "../src/model-router.mjs";
import { openDailyCapabilities } from "../src/runtime/daily-capabilities.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function monitorFixture() {
  return [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, primary: true }];
}

test("sendQuickReply activa ejecucion tras pensamiento", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const ctrl = createCompanionController({
    companionOptions: { monitors: monitorFixture() },
    kortClient: {
      conversar: async () => {
        await gate;
        return { texto: "listo" };
      }
    }
  });
  const pending = ctrl.sendQuickReply("hola");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(ctrl.companion.getState(), "ejecucion");
  const blocked = ctrl.tryDisplayNextNotification(Date.now());
  assert.equal(blocked.displayed, false);
  assert.equal(blocked.reason, "thinking_interrupt_blocked");
  release();
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(ctrl.companion.getState(), "conversacion");
});

test("build-windows sincroniza kort-identity antes de empaquetar", async () => {
  const source = await readFile(path.join(REPO, "apps/desktop-windows/scripts/build-windows.mjs"), "utf8");
  assert.match(source, /sync-kort-identity-renderer\.mjs/);
  const syncAt = source.indexOf("sync-kort-identity-renderer.mjs");
  const stageAt = source.indexOf("stage-kort-runtime.mjs");
  assert.ok(syncAt >= 0 && stageAt > syncAt);
});

test("ejecucion usa hoja original de pensamiento, nunca reposo ni PLACEHOLDER", async () => {
  assert.equal(motionState("ejecucion"), "pensamiento");
  assert.equal(MOTIONS[motionState("ejecucion")].file, "pensamiento");
  const motion = await readFile(path.join(REPO, "apps/desktop-windows/renderer/kort-motion.mjs"), "utf8");
  assert.equal(motion.includes("PLACEHOLDER"), false);
  assert.match(motion, /kort-asset:\/\/motion\//);
  const html = await readFile(path.join(REPO, "apps/desktop-windows/renderer/index.html"), "utf8");
  assert.match(html, /kort-original\/motion\/reposo\.png/);
  assert.equal(html.includes("companion-v1/avatar-reposo.svg"), false);
  const app = await readFile(path.join(REPO, "apps/desktop-windows/renderer/app.js"), "utf8");
  assert.match(app, /motionAssetUrl/);
  assert.equal(app.includes("companion-v1/avatar-"), false);
});

test("iconos Windows originales cableados en builder y proceso principal", async () => {
  await access(path.join(REPO, "apps/desktop-windows/assets/kort-original/Kort.ico"));
  await access(path.join(REPO, "apps/desktop-windows/assets/kort-original/Kort-icon.png"));
  const builder = await readFile(path.join(REPO, "apps/desktop-windows/electron-builder.yml"), "utf8");
  assert.match(builder, /icon:\s*assets\/kort-original\/Kort\.ico/);
  const mainApp = await readFile(path.join(REPO, "apps/desktop-windows/electron/main-app.mjs"), "utf8");
  assert.match(mainApp, /Kort\.ico/);
  assert.match(mainApp, /Kort-icon\.png/);
  assert.match(mainApp, /resolveTrayIcon/);
});

test("WealthOs se redescubre si el fichero aparece después del arranque", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-wo-late-"));
  const discoveryPath = path.join(dir, "wealthos-kortia-bridge.json");
  const stub = await startWealthOsStubServer();
  const bridge = await createKortiaFinanceBridge({
    dataDir: path.join(dir, "ledger"),
    discoveryPath,
    env: {},
    allowDefaultLoopback: false
  });
  assert.equal(bridge.wealthOsConfigured, false);
  const port = Number(new URL(stub.baseUrl).port);
  await writeFile(
    discoveryPath,
    JSON.stringify({ host: "127.0.0.1", port, token: stub.token, pid: process.pid }),
    "utf8"
  );
  const preview = await bridge.previewInvoice({
    baseImposableCents: 100_000,
    vatRateBps: 2100,
    date: "2026-12-10",
    documentSourceId: "SYNTH-LATE-0001",
    documentOrigin: "test_fixture"
  });
  assert.equal(preview.operation, "compute");
  assert.equal(bridge.wealthOsConfigured, true);
  await stub.close();
});

test("workflow conserva suite Windows y el job Kort Lab v1 de PR #42", async () => {
  const workflow = await readFile(path.join(REPO, ".github/workflows/synthetic.yml"), "utf8");
  assert.match(workflow, /Kort suite · Windows/);
  assert.match(workflow, /Kort Lab v1 · Windows/);
  assert.match(workflow, /lab\/evaluacion-v1\/self-test\.mjs/);
  assert.match(workflow, /hashFiles\('lab\/evaluacion-v1\/self-test\.mjs'\)/);
});

test("capacidades diarias siguen en defaults seguros y documentadas", async () => {
  assert.equal(DAILY_PRIMARY_MODEL, "qwen3:8b");
  assert.equal(DAILY_FALLBACK_MODEL, "qwen3.5:4b");
  const dir = await mkdtemp(path.join(tmpdir(), "kort-safe-"));
  const caps = await openDailyCapabilities({ home: dir, env: { KORT_GOOGLE_MODE: "live" } });
  assert.equal(caps.googleMode, "fixture");
  caps.close();
  const doc = await readFile(path.join(REPO, "docs/verificacion/consolidacion-candidata-2026-12-19.md"), "utf8");
  assert.match(doc, /KORT_MODEL_ROUTER/);
  assert.match(doc, /think: false/);
  assert.match(doc, /qwen3:8b/);
  assert.match(doc, /qwen3\.5:4b/);
  assert.match(doc, /src\/rag\//);
  assert.match(doc, /kort_jobs|trabajos persistentes/);
  assert.match(doc, /setup-personal-oauth\.mjs --apply/);
});

test("capturas preview-captures obsoletas ya no están en el árbol", async () => {
  await assert.rejects(() => access(path.join(REPO, "apps/desktop-windows/assets/preview-captures/reposo.png")));
});
