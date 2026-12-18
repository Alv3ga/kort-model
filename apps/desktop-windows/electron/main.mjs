import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import os from "node:os";
import { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage } from "electron";
import { TRAY_ICON_DATA_URL } from "./tray-icon.mjs";
import { createCompanionController } from "../lib/companion-controller.mjs";
import { loadDesktopConfig } from "../lib/desktop-config.mjs";
import { createKortLoopbackClient } from "../lib/kort-loopback-client.mjs";
import { createSettingsStore } from "../lib/persist-settings.mjs";
import { computeInteractiveRegions, pointInRegions } from "../lib/placeholder-visual.mjs";
import { DEFAULT_HOME_ANCHOR } from "../../../src/desktop-companion/constants.mjs";
import { resolveMonitorWorkArea } from "../../../src/desktop-companion/position.mjs";
import { createUnifiedAcerBridge } from "../../../src/unified-acer-bridge.mjs";
import { resolveAvatarAssetBundle, spriteIdForCompanionState } from "../lib/avatar-assets.mjs";
import { createVoiceDesktopBridge } from "../lib/voice-desktop-bridge.mjs";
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
let tray = null;
let controller = null;
let unifiedBridge = null;
let personalSyncTimer = null;
let config = loadDesktopConfig();
let clickThroughEnabled = config.clickThroughDefault;
let returnHomeTimer = null;
let appearanceTimer = null;
let voiceBridge = null;
let appQuitting = false;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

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
  controller.setViewExtras({
    avatarSpriteId: spriteIdForCompanionState(controller.companion.getState()),
    appearanceProgress: controller.companion.getAppearanceProgress(),
  });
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
  voiceBridge = createVoiceDesktopBridge({ useMocks: true });
  const avatarBundle = await resolveAvatarAssetBundle();
  controller.setViewExtras({
    avatar: avatarBundle,
    avatarSpriteId: spriteIdForCompanionState(controller.companion.getState()),
  });
  controller.startEntryAppearance();
  startAppearanceLoop();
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

function startAppearanceLoop() {
  if (appearanceTimer) return;
  appearanceTimer = setInterval(() => {
    if (!controller) return;
    if (controller.companion.getState() === "aparicion") {
      controller.tickAppearance(0.14);
      controller.setViewExtras({
        avatarSpriteId: spriteIdForCompanionState("aparicion"),
        appearanceProgress: controller.companion.getAppearanceProgress(),
      });
      pushView();
      if (controller.companion.getState() !== "aparicion") {
        clearInterval(appearanceTimer);
        appearanceTimer = null;
      }
    } else {
      clearInterval(appearanceTimer);
      appearanceTimer = null;
    }
  }, 48);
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

function showMainWindow() {
  if (!mainWindow) return;
  mainWindow.show();
  mainWindow.focus();
}

function hideMainWindow() {
  mainWindow?.hide();
}

function userReturnHomeFromShell() {
  const r = controller?.returnHome();
  if (controller?.companion.getState() === "regreso") startReturnHomeLoop();
  syncWindowToCompanion();
  pushView();
  return r;
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: "Mostrar Kort", click: () => showMainWindow() },
    { label: "Ocultar", click: () => hideMainWindow() },
    { label: "Regresar a casa", click: () => userReturnHomeFromShell() },
    { type: "separator" },
    {
      label: "Salir",
      click: () => {
        appQuitting = true;
        app.quit();
      },
    },
  ]);
}

function ensureTray() {
  if (!config.trayEnabled || tray) return;
  const icon = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
  tray = new Tray(icon);
  tray.setToolTip("Kort (PLACEHOLDER — v0)");
  tray.setContextMenu(buildTrayMenu());
  tray.on("double-click", () => showMainWindow());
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
    skipTaskbar: config.skipTaskbar,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.on("close", (event) => {
    if (config.closeToTray && !appQuitting) {
      event.preventDefault();
      hideMainWindow();
    }
  });
  syncWindowToCompanion();
  mainWindow.setAlwaysOnTop(config.alwaysOnTop, "floating");
  await mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  ensureTray();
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
  ipcMain.handle("kort:toggleBubbleDetail", () => {
    const r = controller?.toggleBubbleDetail();
    pushView();
    return r;
  });
  ipcMain.handle("kort:setSilentMode", (_e, enabled) => {
    if (enabled) controller?.silenceNotifications(Date.now() + 3600_000);
    else controller?.clearSilentMode();
    pushView();
    return controller?.companion.bubbles.silentMode ?? false;
  });
  ipcMain.handle("kort:receiveDocument", (_e, meta) => {
    const r = controller?.receiveDocument(meta ?? {});
    if (controller?.companion.getState() === "pensamiento") {
      /* usuario puede revisar antes de harness */
    }
    pushView();
    return r;
  });
  ipcMain.handle("kort:voicePushStart", () => {
    const ok = voiceBridge?.pushToTalkStart() ?? false;
    if (ok) {
      controller?.companion.onUserAttention();
      pushView();
    }
    return { ok };
  });
  ipcMain.handle("kort:voicePushEnd", async (_e, payload) => {
    const bytes = payload?.audio ? new Uint8Array(payload.audio) : new Uint8Array(0);
    const utter = await voiceBridge?.completeUtterance(bytes, { alreadyListening: true });
    if (!utter?.ok) return utter ?? { ok: false };
    if (utter.routed?.kind === "operating_mode") {
      controller?.companion.presentReply(utter.routed.text ?? utter.text);
      pushView();
      return utter;
    }
    await controller?.sendQuickReply(utter.text, { via: "voice" });
    pushView();
    return utter;
  });
}

function onDisplayMetricsChanged() {
  if (!controller) return;
  const monitors = monitorsFromElectron();
  controller.companion.position.setMonitors(monitors);
  syncWindowToCompanion();
  pushView();
}

app.on("second-instance", () => {
  showMainWindow();
});

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  registerIpc();
  await createWindow();
  screen.on("display-metrics-changed", onDisplayMetricsChanged);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showMainWindow();
  });
});

app.on("before-quit", () => {
  appQuitting = true;
  if (personalSyncTimer) clearInterval(personalSyncTimer);
  if (returnHomeTimer) clearInterval(returnHomeTimer);
  if (appearanceTimer) clearInterval(appearanceTimer);
  voiceBridge = null;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && !config.closeToTray) app.quit();
});

export { ROOT };