import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDesktopConfig } from "../apps/desktop-windows/lib/desktop-config.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("config: bandeja y barra de tareas configurables por entorno", () => {
  const cfg = loadDesktopConfig({
    KORT_DESKTOP_TRAY: "true",
    KORT_DESKTOP_SKIP_TASKBAR: "false",
    KORT_DESKTOP_CLOSE_TO_TRAY: "1",
  });
  assert.equal(cfg.trayEnabled, true);
  assert.equal(cfg.skipTaskbar, false);
  assert.equal(cfg.closeToTray, true);
});

test("entry Electron: inicializa kort-runtime antes del arranque", async () => {
  const mainPath = path.join(repoRoot, "apps/desktop-windows/electron/main.mjs");
  const source = await readFile(mainPath, "utf8");
  assert.match(source, /initKortRuntimeForElectron/);
  assert.match(source, /main-app\.mjs/);
});

test("shell Electron: instancia única, bandeja y cierre a bandeja", async () => {
  const mainPath = path.join(repoRoot, "apps/desktop-windows/electron/main-app.mjs");
  const source = await readFile(mainPath, "utf8");
  assert.match(source, /requestSingleInstanceLock/);
  assert.match(source, /second-instance/);
  assert.match(source, /new Tray/);
  assert.match(source, /closeToTray/);
  assert.match(source, /contextIsolation:\s*true/);
});

test("lanzador unificado referencia servidor y Electron", async () => {
  const launcher = path.join(repoRoot, "scripts/start-kort-desktop-windows.mjs");
  const source = await readFile(launcher, "utf8");
  assert.match(source, /scripts\/kort\.mjs/);
  assert.match(source, /npm/);
});