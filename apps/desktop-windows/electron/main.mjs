import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import os from "node:os";
import { app, BrowserWindow, ipcMain, screen } from "electron";
import { createCompanionController } from "../lib/companion-controller.mjs";
import { loadDesktopConfig } from "../lib/desktop-config.mjs";
import { createKortLoopbackClient } from "../lib/kort-loopback-client.mjs";
import { createSettingsStore } from "../lib/persist-settings.mjs";
import { computeInteractiveRegions, pointInRegions } from "../lib/placeholder-visual.mjs";
import { DEFAULT_HOME_ANCHOR } from "../../../src/desktop-companion/constants.mjs";
import { resolveMonitorWorkArea } from "../../../src/desktop-companion/position.mjs";
import { createUnifiedAcerBridge } from "../../../src/unified-acer-bridge.mjs";
import {
  computeWindowPlacement,
  DESKTOP_WINDOW_SIZE,
} from "../lib/window-geometry.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../..");
const WINDOW_W = DESKTOP_WINDOW_SIZE.width;
const WINDOW_H = DESKTOP_WINDOW_SIZE.height;

let lastLayoutOffset = { x: 0, y: 0 };

let mainWindow = null;
let controller = null;
let unifiedBridge = null;
let personalSyncTimer = null;
let config = loadDesktopConfig();
let clickThroughEnabled = config.clickThroughDefault;
let returnHomeTimer = null;

async function readKortCredential() {
  const home = process.env.KORT_HOME || path.join(os.homedir(), ".kort-local");
  const file = path.join(home, "credencial.txt");
  try {
    const token = (await readFile(file, "utf8")).trim();
    if (/^[a-f0-9]{64}$/.test(token)) return token;
  } catch {
    /* sin credencial hasta que exista --serve */
  }
  return null;
}

function monitorsFromElectron() {
  return screen.getAllDisplays().map((d, index) => ({
    index,
    x: d.bounds.x,
    y: d.bounds.y,
    width: d.bounds.width,
    height: d.bounds.height,
    workArea: {
      x: d.workArea.x,
      y: d.workArea.y,
      width: d.workArea.width,
      height: d.workArea.height,
    },
  }));
}

function resolveCompanionWorkArea() {
  if (!controller) {
    return { x: 0, y: 0, width: 1920, height: 1040 };
  }
  const anchor = controller.companion.position.getHomeAnchor();
  const monitors = monitorsFromElectron();
  return resolveMonitorWorkArea(monitors, anchor.monitorIndex);
}

function computePlacementFromController() {
  const pos = controller.companion.position.getPosition();
  const workArea = resolveCompanionWorkArea();
  return computeWindowPlacement(pos, workArea);
}

function pushView() {
  if (!mainWindow || !controller) return;
  const view = controller.getView();
  const placement = computePlacementFromController();
  lastLayoutOffset = placement.layoutOffset;
  mainWindow.webContents.send("kort:view", {
    ...view,
    windowLayout: {
      layoutOffset: placement.layoutOffset,
      windowBounds: placement.bounds,
    },
    config: {
      model: config.model,
      alwaysOnTop: config.alwaysOnTop,
      clickThrough: clickThroughEnabled,
    },
  });
}

function syncWindowToCompanion() {
  if (!mainWindow || !controller) return;
  const placement = computePlacementFromController();
  lastLayoutOffset = placement.layoutOffset;
  const { bounds } = placement;
  mainWindow.setBounds({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  });
}

function updateClickThroughAt(x, y) {
  if (!mainWindow || !clickThroughEnabled) return;
  const regions = computeInteractiveRegions(
    { width: WINDOW_W, height: WINDOW_H },
    null,
    undefined,
    lastLayoutOffset,
  );
  const interactive = pointInRegions(x, y, regions);
  mainWindow.setIgnoreMouseEvents(!interactive, { forward: true });
  mainWindow.webContents.send("kort:passthrough", { interactive });
}

async function initController() {
  const store = createSettingsStore({
    read: async () => {
      const p = path.join(app.getPath("userData"), "companion-settings.json");
      try {
        return JSON.parse(await readFile(p, "utf8"));
      } catch {
        return {};
      }
    },
    write: async (data) => {
      const { writeFile, mkdir } = await import("node:fs/promises");
      const dir = app.getPath("userData");
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "companion-settings.json"), JSON.stringify(data, null, 2), "utf8");
    },
  });
  const homeAnchor = await store.getHomeAnchor(DEFAULT_HOME_ANCHOR);
  const monitors = monitorsFromElectron();
  const credential = await readKortCredential();
  const kortClient = credential
    ? createKortLoopbackClient({ baseUrl: config.kortBaseUrl, credential })
    : null;
  unifiedBridge = await createUnifiedAcerBridge();
  controller = createCompanionController({
    companionOptions: {
      monitors,
      homeAnchor,
      bubbles: { prefersReducedMotion: config.reducedMotion },
    },
    kortClient,
    unifiedBridge,
  });
  controller.companion.position.snapToHome();
  await controller.refreshPersonalAlerts();
  if (personalSyncTimer) clearInterval(personalSyncTimer);
  personalSyncTimer = setInterval(async () => {
    try {
      await controller?.refreshPersonalAlerts();
      controller?.tickProactiveQueue();
      pushView();
    } catch {
      /* fixtures sintéticas — sin datos reales */
    }
  }, 60_000);
  syncWindowToCompanion();
}

function startReturnHomeLoop() {
  if (returnHomeTimer) return;
  returnHomeTimer = setInterval(() => {
    if (!controller) return;
    if (controller.companion.getState() === "regreso") {
      controller.tickMotion(28);
      syncWindowToCompanion();
      pushView();
      if (controller.companion.getState() !== "regreso") {
        clearInterval(returnHomeTimer);
        returnHomeTimer = null;
      }
    } else {
      clearInterval(returnHomeTimer);
      returnHomeTimer = null;
    }
  }, 16);
}

async function createWindow() {
  await initController();
  mainWindow = new BrowserWindow({
    width: WINDOW_W,
    height: WINDOW_H,
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: config.alwaysOnTop,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  syncWindowToCompanion();
  mainWindow.setAlwaysOnTop(config.alwaysOnTop, "floating");
  await mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  pushView();
}

function registerIpc() {
  ipcMain.handle("kort:getState", () => controller?.getView() ?? null);
  ipcMain.handle("kort:dragStart", () => {
    controller?.onDragStart();
    return true;
  });
  ipcMain.handle("kort:dragDelta", (_e, { dx, dy }) => {
    controller?.onDragDelta(dx, dy);
    syncWindowToCompanion();
    pushView();
    return controller?.companion.position.getPosition();
  });
  ipcMain.handle("kort:dragEnd", () => {
    controller?.onDragEnd();
    return true;
  });
  ipcMain.handle("kort:returnHome", () => {
    const r = controller?.returnHome();
    startReturnHomeLoop();
    pushView();
    return r;
  });
  ipcMain.handle("kort:sendMessage", async (_e, text) => {
    const r = await controller?.sendQuickReply(text);
    syncWindowToCompanion();
    pushView();
    return r;
  });
  ipcMain.handle("kort:dismiss", () => {
    const r = controller?.dismissUi();
    if (controller?.companion.getState() === "regreso") startReturnHomeLoop();
    pushView();
    return r;
  });
  ipcMain.handle("kort:setAlwaysOnTop", (_e, enabled) => {
    config = { ...config, alwaysOnTop: Boolean(enabled) };
    mainWindow?.setAlwaysOnTop(config.alwaysOnTop, "floating");
    pushView();
    return config.alwaysOnTop;
  });
  ipcMain.handle("kort:setClickThrough", (_e, enabled) => {
    clickThroughEnabled = Boolean(enabled);
    if (!clickThroughEnabled) mainWindow?.setIgnoreMouseEvents(false);
    pushView();
    return clickThroughEnabled;
  });
  ipcMain.on("kort:pointer", (_e, { x, y }) => {
    updateClickThroughAt(x, y);
  });
}

function onDisplayMetricsChanged() {
  if (!controller) return;
  const monitors = monitorsFromElectron();
  controller.companion.position.setMonitors(monitors);
  syncWindowToCompanion();
  pushView();
}

app.whenReady().then(async () => {
  registerIpc();
  await createWindow();
  screen.on("display-metrics-changed", onDisplayMetricsChanged);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

export { ROOT };