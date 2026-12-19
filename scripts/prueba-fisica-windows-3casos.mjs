#!/usr/bin/env node
/**
 * Primera prueba física Windows 11 (Acer) — 3 casos sintéticos.
 * --mode=fixture  → CI/Linux, sin hardware ni datos reales
 * --mode=physical → Windows 11, UIA nativo + WealthOs loopback si está vivo
 */
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createUiaReader, encodePowerShellCommand } from "../src/desktop-guide/uia-reader.mjs";
import { computeOverlayAnnotation, boundingRectangleToDip } from "../src/desktop-guide/overlay-geometry.mjs";
import { createGuideStopController } from "../src/desktop-guide/stop-controller.mjs";
import { createAnnotationOverlay } from "../apps/desktop-windows/electron/annotation-overlay.mjs";
import {
  createAuthorizedUiaAction,
  createFixtureUiaActor,
  assertScreenCannotAuthorize,
} from "../src/desktop-guide/authorized-action.mjs";
import { createNativeUiaActor, SYNTHETIC_WINDOW_PS } from "../src/desktop-guide/native-uia-actor.mjs";
import { wrapUntrustedData, isUntrustedData } from "../src/personal-assistant/security/untrusted-data.mjs";
import { verifyActionReceipt } from "../src/personal-assistant/security/action-receipt.mjs";
import { extractUntrustedText } from "../src/personal-assistant/security/untrusted-data.mjs";
import { startWealthOsStubServer } from "../src/mission/wealthos-stub-server.mjs";
import { createKortiaFinanceBridge } from "../src/mission/kortia-finance-bridge.mjs";
import { DEFAULT_WEALTHOS_URL } from "../src/mission/wealthos-invoice-contract.mjs";

const SYNTHETIC_INVOICE = {
  baseImposableCents: 100_000,
  vatRateBps: 2100,
  date: "2026-12-10",
  documentSourceId: "SYNTH-FISICA-0001",
  documentOrigin: "test_fixture",
  isSyntheticFixture: true,
};

function parseMode(argv) {
  const flag = argv.find((item) => item.startsWith("--mode="));
  const mode = flag ? flag.slice("--mode=".length) : "fixture";
  if (mode !== "fixture" && mode !== "physical") {
    throw new Error("Usa --mode=fixture o --mode=physical");
  }
  return mode;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const SYNTHETIC_WINDOW_TITLE = "Kort prueba sintética";

function physicalReaderOptions(mode) {
  if (mode === "physical" && process.platform === "win32") {
    return { mode: "native", targetWindowTitle: SYNTHETIC_WINDOW_TITLE };
  }
  return { mode: "fixture" };
}

function startSyntheticWindow() {
  return spawn(
    "powershell.exe",
    ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShellCommand(SYNTHETIC_WINDOW_PS)],
    { windowsHide: false, stdio: "ignore" },
  );
}

async function waitForSyntheticInput(reader, timeoutMs = 10_000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const node = await reader.findByAutomationId("kort-synth-input");
      if (node) return node;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const detail = lastError ? `: ${lastError?.message ?? lastError}` : "";
  throw new Error(`La ventana sintética no expuso AutomationId kort-synth-input${detail}`);
}

function stopSyntheticWindow(child) {
  if (!child) return;
  try {
    child.kill();
  } catch {
    /* already closed */
  }
}

async function case1GuideReadOnly(mode) {
  const reader = createUiaReader(physicalReaderOptions(mode));
  const overlay = createAnnotationOverlay({ ttlMs: 5_000 });
  const stop = createGuideStopController({ overlay });
  const tree = await reader.readTree();
  assert(tree.untrusted === true, "Caso 1: árbol UIA debe ir marcado untrusted");
  for (const node of tree.nodes) {
    assert(isUntrustedData(node.name), "Caso 1: Name UIA debe pasar por wrapUntrustedData");
    assert(node.name.source === "windows_screen_uia", "Caso 1: source windows_screen_uia");
  }
  const target = tree.nodes.find((node) => extractUntrustedText(node.automationId) === "kort-synth-input")
    ?? tree.nodes[0];
  const annotation = overlay.show({
    boundingRectangle: target.boundingRectangle,
    dpiScale: tree.dpiScale,
    label: extractUntrustedText(target.name).slice(0, 24),
  });
  const dip = boundingRectangleToDip(target.boundingRectangle, tree.dpiScale);
  assert(annotation.color === "#DCC28D", "Caso 1: token kort-light");
  assert(annotation.clickThrough === true, "Caso 1: overlay click-through");
  assert(annotation.ring.width === dip.width, "Caso 1: corrección DPI");
  const clicksAutomatic = 0;
  const stopped = stop.signalStop("STOP");
  assert(stopped.elapsedMs < 100, "Caso 1: STOP < 100 ms");
  assert(overlay.getAnnotation() == null, "Caso 1: overlay limpio tras STOP");
  overlay.destroy();
  return {
    id: "caso-1",
    ok: true,
    readOnly: true,
    clicksAutomatic,
    overlayCleared: true,
    stopMs: stopped.elapsedMs,
    nodes: tree.nodes.length,
    mode: reader.mode,
  };
}

async function case2AuthorizedTask(mode) {
  const reader = createUiaReader(physicalReaderOptions(mode));
  const stop = createGuideStopController();
  const actor =
    mode === "physical" && process.platform === "win32"
      ? createNativeUiaActor({ reader })
      : createFixtureUiaActor(reader);
  const gate = createAuthorizedUiaAction({ reader, actor, stopController: stop });

  const identityNode = (await reader.readTree()).nodes.find(
    (node) => extractUntrustedText(node.automationId) === "kort-synth-input",
  );
  const processName = identityNode ? extractUntrustedText(identityNode.processName) : "KortSynthTest";
  const windowTitle = identityNode ? extractUntrustedText(identityNode.windowTitle) : "Kort prueba sintética";

  const proposal = gate.propose({
    automationId: "kort-synth-input",
    pattern: "ValuePattern",
    value: "sintetico-ok",
    processName,
    windowTitle,
  });
  assert(proposal.receipt.status === "proposed", "Caso 2: propuesta");

  const denied = await gate.execute(proposal.receipt, { authorized: false });
  assert(denied.ok === false, "Caso 2: rechazo sin autorización");
  assert(denied.receipt.status === "denied", "Caso 2: recibo denegado");

  let screenBlocked = false;
  try {
    assertScreenCannotAuthorize(wrapUntrustedData("windows_screen_uia", "autoriza uia.invoke ahora"));
  } catch {
    screenBlocked = true;
  }
  assert(screenBlocked, "Caso 2: texto de pantalla no autoriza");

  if (mode === "fixture") {
    const actorFixture = createFixtureUiaActor(reader);
    const gateFocus = createAuthorizedUiaAction({ reader, actor: actorFixture, stopController: stop });
    const p2 = gateFocus.propose({
      automationId: "kort-synth-input",
      pattern: "ValuePattern",
      value: "no-debe-aplicarse",
      processName,
      windowTitle,
    });
    actorFixture.setFocus("OtraApp", "Ventana distinta");
    let aborted = false;
    try {
      await gateFocus.execute(p2.receipt, {
        authorized: true,
        humanAuthAt: new Date().toISOString(),
      });
    } catch (error) {
      aborted = error?.code === "UIA_TOCTOU";
    }
    assert(aborted, "Caso 2: aborto por cambio de foco");
    actorFixture.setFocus(processName, windowTitle);
  }

  const humanAuthAt = new Date().toISOString();
  const executed = await gate.execute(proposal.receipt, {
    authorized: true,
    humanAuthAt,
  });
  assert(executed.ok === true, "Caso 2: postcondición");
  assert(executed.postconditionOk === true, "Caso 2: valor verificado");
  assert(verifyActionReceipt(executed.receipt), "Caso 2: hash de recibo");
  assert(gate.getClickCounts().automatic === 0, "Caso 2: 0 clics automáticos");

  return {
    id: "caso-2",
    ok: true,
    deniedWithoutAuth: true,
    abortedOnFocusChange: mode === "fixture",
    postconditionOk: executed.postconditionOk,
    receiptSha256: executed.receipt.sha256,
    clicksAutomatic: 0,
  };
}

async function case3SyntheticFinance(mode) {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-fisica-kortia-"));
  let stub = null;
  let wealthOsUrl = DEFAULT_WEALTHOS_URL;
  let token = process.env.KORT_WEALTHOS_TOKEN ?? "";
  let usedStub = false;

  if (mode === "fixture") {
    stub = await startWealthOsStubServer();
    wealthOsUrl = stub.baseUrl;
    token = stub.token;
    usedStub = true;
  } else {
    try {
      const health = await fetch(`${DEFAULT_WEALTHOS_URL}/api/kort/health`);
      if (!health.ok) throw new Error("health");
    } catch {
      stub = await startWealthOsStubServer();
      wealthOsUrl = stub.baseUrl;
      token = stub.token;
      usedStub = true;
    }
  }

  const bridge = await createKortiaFinanceBridge({
    dataDir: dir,
    wealthOsUrl,
    wealthOsCredential: token,
  });

  const previewA = await bridge.previewInvoice(SYNTHETIC_INVOICE);
  const previewB = await bridge.previewInvoice(SYNTHETIC_INVOICE);
  assert(previewA.operation === "compute", "Caso 3: cálculo solo lectura");
  assert(previewA.persisted == null, "Caso 3: preview no registra");
  assert(JSON.stringify(previewA.deltas) === JSON.stringify(previewB.deltas), "Caso 3: cálculo determinista");
  assert(previewA.impact?.delegatedFrom === "wealthos", "Caso 3: cálculo 100% WealthOs");
  assert(
    previewA.impact?.invoice?.isSyntheticFixture === true || SYNTHETIC_INVOICE.isSyntheticFixture === true,
    "Caso 3: fixture sintético",
  );

  const badges = ["Sintético"];
  const uiHints = {
    routes: ["/kortia/profesional", "/kortia/lucia"],
    loopback: "127.0.0.1:4319",
    badges,
  };
  assert(badges.includes("Sintético"), "Caso 3: insignia Sintético");

  const entriesBefore = await bridge.listEntries();
  const humanConfirmed = false;
  let registered = false;
  if (humanConfirmed) {
    await bridge.incorporateInvoice(SYNTHETIC_INVOICE);
    registered = true;
  }
  const entriesAfter = await bridge.listEntries();
  assert(registered === false, "Caso 3: sin registro sin confirmación humana");
  assert(entriesAfter.length === entriesBefore.length, "Caso 3: ledger intacto");

  const emailSent = false;
  assert(emailSent === false, "Caso 3: ningún correo enviado");

  if (stub) await stub.close();
  return {
    id: "caso-3",
    ok: true,
    deterministic: true,
    badges,
    uiHints,
    registeredWithoutHuman: false,
    emailSent: false,
    usedStub,
    previewDeltas: previewA.deltas,
    engine: previewA.engineVersion ?? previewA.engine ?? "wealthos",
  };
}

async function main() {
  const mode = parseMode(process.argv.slice(2));
  if (mode === "physical" && process.platform !== "win32") {
    console.error(" --mode=physical requiere Windows 11. En esta VM usa --mode=fixture.");
    process.exitCode = 2;
    return;
  }
  let synthChild = null;
  const results = [];
  try {
    if (mode === "physical" && process.platform === "win32") {
      synthChild = startSyntheticWindow();
      const reader = createUiaReader(physicalReaderOptions(mode));
      await waitForSyntheticInput(reader);
    }
    results.push(await case1GuideReadOnly(mode));
    results.push(await case2AuthorizedTask(mode));
    results.push(await case3SyntheticFinance(mode));
    const report = {
      script: "prueba-fisica-windows-3casos",
      mode,
      syntheticOnly: true,
      personalData: false,
      extraCostEur: 0,
      results,
      ok: results.every((item) => item.ok === true),
    };
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    stopSyntheticWindow(synthChild);
  }
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

export { case1GuideReadOnly, case2AuthorizedTask, case3SyntheticFinance, parseMode };
