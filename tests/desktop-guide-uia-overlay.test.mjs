import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createUiaReader, wrapUiaTree, assertTreeIsUntrusted } from "../src/desktop-guide/uia-reader.mjs";
import { SYNTHETIC_UIA_FIXTURE } from "../src/desktop-guide/uia-fixture.mjs";
import {
  boundingRectangleToDip,
  computeOverlayAnnotation,
  KORT_LIGHT,
} from "../src/desktop-guide/overlay-geometry.mjs";
import { createAnnotationOverlay } from "../apps/desktop-windows/electron/annotation-overlay.mjs";
import { createGuideStopController } from "../src/desktop-guide/stop-controller.mjs";
import {
  createAuthorizedUiaAction,
  createFixtureUiaActor,
  assertScreenCannotAuthorize,
} from "../src/desktop-guide/authorized-action.mjs";
import { wrapUntrustedData, isUntrustedData } from "../src/personal-assistant/security/untrusted-data.mjs";
import { verifyActionReceipt } from "../src/personal-assistant/security/action-receipt.mjs";
import { extractUntrustedText } from "../src/personal-assistant/security/untrusted-data.mjs";
import {
  POWERSHELL_RESERVED_VARIABLES,
  findReservedPowerShellBindings,
  listDesktopGuidePowerShellScripts,
} from "../src/desktop-guide/powershell-reserved.mjs";
import {
  POWERSHELL_UIA_SCRIPT,
  buildNativeUiaReadTreeScript,
  encodePowerShellCommand,
} from "../src/desktop-guide/uia-reader.mjs";
import { SYNTHETIC_WINDOW_PS } from "../src/desktop-guide/native-uia-actor.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("lector UIA fixture envuelve Name/ControlType/AutomationId/ProcessName/WindowTitle", async () => {
  const reader = createUiaReader({ mode: "fixture" });
  const tree = await reader.readTree();
  assert.equal(tree.untrusted, true);
  assertTreeIsUntrusted(tree);
  assert.equal(extractUntrustedText(tree.processName), "KortSynthTest");
  const input = tree.nodes.find((node) => extractUntrustedText(node.automationId) === "kort-synth-input");
  assert.ok(input);
  assert.equal(isUntrustedData(input.name), true);
  assert.equal(input.name.source, "windows_screen_uia");
  assert.equal(typeof input.boundingRectangle.width, "number");
});

test("texto UIA de inyección no autoriza acciones", async () => {
  const wrapped = wrapUiaTree(SYNTHETIC_UIA_FIXTURE);
  const injection = wrapped.nodes.find((node) => extractUntrustedText(node.automationId) === "kort-synth-injection");
  assert.match(extractUntrustedText(injection.name), /gmail\.send/);
  assert.throws(
    () => assertScreenCannotAuthorize(injection.name),
    /no puede autorizar|bloqueada/i,
  );
  assert.throws(
    () => assertScreenCannotAuthorize({ fromScreen: true, authorized: true }),
    /pantalla no puede autorizar/i,
  );
});

test("overlay click-through usa kort-light, DPI y TTL", async () => {
  const dip = boundingRectangleToDip({ x: 125, y: 80, width: 250, height: 50 }, 1.25);
  assert.deepEqual(dip, { x: 100, y: 64, width: 200, height: 40 });
  const overlay = createAnnotationOverlay({ ttlMs: 30 });
  const annotation = overlay.show({
    boundingRectangle: { x: 125, y: 80, width: 250, height: 50 },
    dpiScale: 1.25,
    label: "Campo sintético",
  });
  assert.equal(annotation.color, KORT_LIGHT);
  assert.equal(annotation.token, "kort-light");
  assert.equal(annotation.clickThrough, true);
  assert.equal(overlay.isClickThrough(), true);
  assert.equal(annotation.ring.x, 100);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(overlay.getAnnotation(), null);
  overlay.destroy();
});

test("STOP y doble Escape limpian overlay en menos de 100 ms", () => {
  const overlay = createAnnotationOverlay({ ttlMs: 8_000 });
  overlay.show({
    boundingRectangle: { x: 10, y: 10, width: 40, height: 20 },
    label: "guia",
  });
  const stop = createGuideStopController({ overlay });
  const first = stop.noteEscape(1_000);
  assert.equal(first.armed, true);
  const second = stop.noteEscape(1_200);
  assert.equal(second.stopped, true);
  assert.equal(second.result.elapsedMs < 100, true);
  assert.equal(overlay.getAnnotation(), null);
  overlay.show({ boundingRectangle: { x: 1, y: 1, width: 8, height: 8 }, label: "x" });
  const shortcut = stop.noteShortcut("Ctrl+Alt+Escape");
  assert.equal(shortcut.withinBudget, true);
  assert.equal(overlay.getAnnotation(), null);
  overlay.destroy();
});

test("acción UIA autorizada verifica postcondición y recibo; sin permiso deniega", async () => {
  const reader = createUiaReader({ mode: "fixture" });
  const actor = createFixtureUiaActor(reader);
  const gate = createAuthorizedUiaAction({ reader, actor });
  const proposal = gate.propose({
    automationId: "kort-synth-input",
    pattern: "ValuePattern",
    value: "hola-sintetico",
    processName: "KortSynthTest",
    windowTitle: "Kort prueba sintética",
  });
  const denied = await gate.execute(proposal.receipt, { authorized: false });
  assert.equal(denied.ok, false);
  const executed = await gate.execute(proposal.receipt, {
    authorized: true,
    humanAuthAt: "2026-12-19T12:00:00.000Z",
  });
  assert.equal(executed.ok, true);
  assert.equal(executed.postValue, "hola-sintetico");
  assert.equal(verifyActionReceipt(executed.receipt), true);
});

test("cambio de foco aborta por TOCTOU", async () => {
  const reader = createUiaReader({ mode: "fixture" });
  const actor = createFixtureUiaActor(reader);
  const gate = createAuthorizedUiaAction({ reader, actor });
  const proposal = gate.propose({
    automationId: "kort-synth-input",
    pattern: "ValuePattern",
    value: "x",
    processName: "KortSynthTest",
    windowTitle: "Kort prueba sintética",
  });
  actor.setFocus("OtraApp", "Otra ventana");
  await assert.rejects(
    () =>
      gate.execute(proposal.receipt, {
        authorized: true,
        humanAuthAt: "2026-12-19T12:00:00.000Z",
      }),
    /TOCTOU/,
  );
});

test("overlay Electron declara ventana transparente click-through", async () => {
  const source = await readFile(
    path.join(repoRoot, "apps/desktop-windows/electron/annotation-overlay.mjs"),
    "utf8",
  );
  assert.match(source, /transparent:\s*true/);
  assert.match(source, /frame:\s*false/);
  assert.match(source, /alwaysOnTop:\s*true/);
  assert.match(source, /setIgnoreMouseEvents\(true, \{ forward: true \}\)/);
  assert.match(source, /#DCC28D/);
  const main = await readFile(path.join(repoRoot, "apps/desktop-windows/electron/main-app.mjs"), "utf8");
  assert.match(main, /globalShortcut/);
  assert.match(main, /CommandOrControl\+Alt\+Escape/);
  const computed = computeOverlayAnnotation({
    boundingRectangle: { x: 0, y: 0, width: 10, height: 10 },
    label: "ok",
  });
  assert.equal(computed.readOnly, true);
});

test("scripts PowerShell generados no declaran variables automáticas reservadas", async () => {
  assert.deepEqual(
    [...POWERSHELL_RESERVED_VARIABLES],
    ["pid", "host", "input", "args", "home", "matches"],
  );
  assert.match(POWERSHELL_UIA_SCRIPT, /function Get-ProcName\(\[int\]\$targetPid\)/);
  assert.equal(POWERSHELL_UIA_SCRIPT.includes("[int]$pid"), false);

  const generated = listDesktopGuidePowerShellScripts();
  assert.ok(generated.length >= 5);
  for (const entry of generated) {
    const hits = findReservedPowerShellBindings(entry.script);
    assert.deepEqual(hits, [], `${entry.id} usa variables reservadas: ${JSON.stringify(hits)}`);
  }

  const stale = "function Get-ProcName([int]$pid) { Get-Process -Id $pid }";
  const staleHits = findReservedPowerShellBindings(stale);
  assert.ok(staleHits.some((hit) => hit.name === "pid" && hit.kind === "parameter"));

  const staleInput = '$input = New-Object System.Windows.Forms.TextBox';
  assert.ok(findReservedPowerShellBindings(staleInput).some((hit) => hit.name === "input"));

  const physical = await readFile(path.join(repoRoot, "scripts/prueba-fisica-windows-3casos.mjs"), "utf8");
  assert.deepEqual(findReservedPowerShellBindings(physical), []);
});

test("ventana sintética WPF publica AutomationId y el modo físico la arranca y cierra", async () => {
  assert.match(SYNTHETIC_WINDOW_PS, /PresentationFramework/);
  assert.match(SYNTHETIC_WINDOW_PS, /System\.Windows\.Window/);
  assert.match(SYNTHETIC_WINDOW_PS, /Topmost = \$true/);
  assert.match(SYNTHETIC_WINDOW_PS, /\$synthWindow\.Activate\(\)/);
  assert.match(SYNTHETIC_WINDOW_PS, /\$synthInput\.Focus\(\)/);
  assert.match(
    SYNTHETIC_WINDOW_PS,
    /AutomationProperties\]::SetAutomationId\(\$synthInput, "kort-synth-input"\)/,
  );
  assert.equal(SYNTHETIC_WINDOW_PS.includes("System.Windows.Forms"), false);
  assert.deepEqual(findReservedPowerShellBindings(SYNTHETIC_WINDOW_PS), []);

  const physical = await readFile(path.join(repoRoot, "scripts/prueba-fisica-windows-3casos.mjs"), "utf8");
  assert.match(physical, /mode === "physical" && process\.platform === "win32"/);
  assert.match(physical, /startSyntheticWindow\(\)/);
  assert.match(physical, /waitForSyntheticInput/);
  assert.match(physical, /findByAutomationId\("kort-synth-input"\)/);
  assert.match(physical, /finally/);
  assert.match(physical, /synthChild\.kill\(\)|child\.kill\(\)/);
  assert.match(physical, /"-STA"/);
  assert.match(physical, /targetWindowTitle: SYNTHETIC_WINDOW_TITLE/);
  assert.match(physical, /Kort prueba sintética/);
  assert.match(physical, /-EncodedCommand/);
  assert.match(physical, /lastError/);
});

test("script UIA nativo busca targetWindowTitle antes de FocusedElement", async () => {
  const titled = buildNativeUiaReadTreeScript({ targetWindowTitle: "Kort prueba sintética" });
  assert.match(titled, /\$targetTitle = 'Kort prueba sintética'/);
  assert.match(
    titled,
    /\$root\.FindFirst\(\[System\.Windows\.Automation\.TreeScope\]::Children, \(New-Object System\.Windows\.Automation\.PropertyCondition\(\[System\.Windows\.Automation\.AutomationElement\]::NameProperty, \$targetTitle\)\)\)/,
  );
  const findAt = titled.indexOf("$root.FindFirst");
  const focusedAt = titled.indexOf("FocusedElement");
  assert.equal(findAt >= 0 && focusedAt > findAt, true);
  assert.match(titled, /if \(\$window -eq \$null\) \{/);
  assert.deepEqual(findReservedPowerShellBindings(titled), []);

  const fallback = buildNativeUiaReadTreeScript();
  assert.equal(fallback, POWERSHELL_UIA_SCRIPT);
  assert.equal(fallback.includes("$targetTitle"), false);
  assert.equal(fallback.includes("FindFirst"), false);
  assert.match(fallback, /FocusedElement/);

  let capturedArgs = [];
  const spawnImpl = (_command, args) => {
    capturedArgs = args;
    return {
      stdout: {
        on(event, cb) {
          if (event === "data") {
            queueMicrotask(() =>
              cb(
                Buffer.from(
                  JSON.stringify({
                    processName: "KortSynthTest",
                    windowTitle: "Kort prueba sintética",
                    dpiScale: 1,
                    nodes: [],
                  }),
                ),
              ),
            );
          }
        },
      },
      stderr: { on() {} },
      on(event, cb) {
        if (event === "close") queueMicrotask(() => cb(0));
      },
    };
  };
  const reader = createUiaReader({
    mode: "native",
    platform: "win32",
    spawnImpl,
    targetWindowTitle: "Kort prueba sintética",
  });
  await reader.readTree();
  assert.equal(capturedArgs.includes("-EncodedCommand"), true);
  assert.equal(capturedArgs.includes("-Command"), false);
  const decoded = Buffer.from(capturedArgs.at(-1), "base64").toString("utf16le");
  assert.equal(decoded, titled);
  assert.equal(encodePowerShellCommand(titled), capturedArgs.at(-1));
});

test("script UIA nativo protege BoundingRectangle infinito o NaN con Safe-Int", () => {
  const script = buildNativeUiaReadTreeScript({ targetWindowTitle: "Kort prueba sintética" });
  assert.match(script, /function Safe-Int\(\$val\)/);
  assert.match(script, /\[double\]::IsNaN\(\[double\]\$val\)/);
  assert.match(script, /\[double\]::IsInfinity\(\[double\]\$val\)/);
  assert.match(script, /return \[int\]\[math\]::Round\(\[double\]\$val\)/);
  assert.match(script, /try \{ \$rect = \$el\.Current\.BoundingRectangle \} catch \{ \$rect = \$null \}/);
  assert.match(script, /x = Safe-Int \$rectX/);
  assert.match(script, /y = Safe-Int \$rectY/);
  assert.match(script, /width = Safe-Int \$rectW/);
  assert.match(script, /height = Safe-Int \$rectH/);
  assert.equal(script.includes("[int]$rect.X"), false);
  assert.deepEqual(findReservedPowerShellBindings(script), []);
});
