import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { importKort, getKortRuntimeRoot } from "../lib/kort-runtime-resolver.mjs";
import { resolveKortHome } from "../lib/kort-home.mjs";
import {
  ensureKortServeSupervised,
  stopKortServeSupervisor,
} from "../lib/kort-serve-supervisor.mjs";
import { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, protocol, net } from "electron";
import { kortAssetRequestToFileUrl } from "../lib/kort-asset-protocol.mjs";
import { TRAY_ICON_DATA_URL } from "./tray-icon.mjs";
import { createCompanionController } from "../lib/companion-controller.mjs";
import { loadDesktopConfig } from "../lib/desktop-config.mjs";
import { createKortLoopbackClient } from "../lib/kort-loopback-client.mjs";
import { createSettingsStore } from "../lib/persist-settings.mjs";
import { computeInteractiveRegions, pointInRegions } from "../lib/placeholder-visual.mjs";
import { resolveAvatarAssetBundle, spriteIdForCompanionState } from "../lib/avatar-assets.mjs";
import { createVoiceDesktopBridge } from "../lib/voice-desktop-bridge.mjs";
import { desktopUiString, trayLanguageLabels } from "../lib/i18n-ui.mjs";
import {
  computeWindowPlacement,
  DESKTOP_WINDOW_SIZE,
} from "../lib/window-geometry.mjs";

const { resolveMonitorWorkArea } = await importKort("src/desktop-companion/position.mjs");
const { resolveLanguage } = await importKort("src/i18n/index.mjs");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = getKortRuntimeRoot();
const WINDOW_W = DESKTOP_WINDOW_SIZE.width;
const WINDOW_H = DESKTOP_WINDOW_SIZE.height;
const ORIGINAL_ICON_ICO = path.join(__dirname, "../assets/kort-original/Kort.ico");
const ORIGINAL_ICON_PNG = path.join(__dirname, "../assets/kort-original/Kort-icon.png");

function loadOriginalNativeImage(filePath) {
  if (!existsSync(filePath)) return null;
  const image = nativeImage.createFromPath(filePath);
  return image.isEmpty() ? null : image;
}

function resolveWindowIcon() {
  return loadOriginalNativeImage(ORIGINAL_ICON_ICO) ?? loadOriginalNativeImage(ORIGINAL_ICON_PNG) ?? undefined;
}

function resolveTrayIcon() {
  const png = loadOriginalNativeImage(ORIGINAL_ICON_PNG);
  if (png) return png.resize({ width: 16, height: 16 });
  const ico = loadOriginalNativeImage(ORIGINAL_ICON_ICO);
  if (ico) return ico.resize({ width: 16, height: 16 });
  return nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
}

let lastLayoutOffset = { x: 0, y: 0 };

let mainWindow = null;
let tray = null;
let controller = null;
let unifiedBridge = null;
let personalSyncTimer = null;
let missionPollTimer = null;
let config = loadDesktopConfig();
let clickThroughEnabled = config.clickThroughDefault;
let returnHomeTimer = null;
let appearanceTimer = null;
let voiceBridge = null;
let appQuitting = false;
/** @type {import("node:child_process").ChildProcess | null} */
let kortServeChild = null;
let companionSettingsStore = null;
let uiLanguage = "es";

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function assertTrustedIpcSender(event) {
  if (!mainWindow) throw new Error("Ventana no lista");
  const frame = event.senderFrame;
  const mainFrame = mainWindow.webContents.mainFrame;
  if (!frame || !mainFrame || frame.url !== mainFrame.url) {
    throw new Error("IPC no autorizado");
  }
}

async function readKortCredential() {
  const home = resolveKortHome();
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
      reducedMotion: config.reducedMotion,
      language: uiLanguage,
      uiLabels: {
        placeholder: desktopUiString("desktop.ui.placeholder", uiLanguage),
        send: desktopUiString("desktop.ui.send", uiLanguage),
        more: desktopUiString("desktop.ui.more", uiLanguage),
      },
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

function ensureWindowInteractive() {
  if (!mainWindow || !clickThroughEnabled) return;
  mainWindow.setIgnoreMouseEvents(false, { forward: true });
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
  const { writeAtomic } = await importKort("src/durable-file.mjs");
  const { DEFAULT_HOME_ANCHOR } = await importKort("src/desktop-companion/constants.mjs");
  const { createUnifiedAcerBridge } = await importKort("src/unified-acer-bridge.mjs");

  companionSettingsStore = createSettingsStore({
    read: async () => {
      const p = path.join(app.getPath("userData"), "companion-settings.json");
      try {
        return JSON.parse(await readFile(p, "utf8"));
      } catch {
        return {};
      }
    },
    write: async (data) => {
      const dir = app.getPath("userData");
      await mkdir(dir, { recursive: true });
      await writeAtomic(
        path.join(dir, "companion-settings.json"),
        `${JSON.stringify(data, null, 2)}\n`,
      );
    },
  });
  const store = companionSettingsStore;
  uiLanguage = resolveLanguage(await store.getLanguage("es"));
  const homeAnchor = await store.getHomeAnchor(DEFAULT_HOME_ANCHOR);
  const monitors = monitorsFromElectron();
  const credential = await readKortCredential();
  const kortClient = credential
    ? createKortLoopbackClient({ baseUrl: config.kortBaseUrl, credential })
    : null;
  unifiedBridge = await createUnifiedAcerBridge({
    allowSyntheticFixtureAlerts: config.demoPersonalAlerts,
  });
  controller = createCompanionController({
    companionOptions: {
      monitors,
      homeAnchor,
      bubbles: { prefersReducedMotion: config.reducedMotion },
    },
    kortClient,
    unifiedBridge,
    getLanguage: () => uiLanguage,
    onBeforeSend: () => pushView(),
    onAfterSend: () => pushView(),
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
  if (kortClient) {
    await deliverFounderObserverToLoopback(kortClient);
  }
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
  if (missionPollTimer) clearInterval(missionPollTimer);
  missionPollTimer = setInterval(async () => {
    try {
      if (!controller?.hasActiveMission?.()) return;
      const res = await controller.pollMissionUpdates();
      if (res?.updated) pushView();
    } catch {
      /* reintento en siguiente tick */
    }
  }, 2500);
  syncWindowToCompanion();
}

async function deliverFounderObserverToLoopback(client) {
  const { defaultObserverPath } = await importKort("src/founder-status.mjs");
  const configured = process.env.KORT_OBSERVER?.trim();
  if (configured && /[\r\n]/.test(configured)) return;
  const observerPath = configured || defaultObserverPath();
  try {
    const { readObserverDatabase } = await importKort("src/observer-db.mjs");
    const rows = readObserverDatabase(observerPath);
    await client.deliverObserver(rows);
  } catch {
    /* observador ausente o ilegible — el núcleo usará su propia ruta */
  }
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

async function setUiLanguage(code) {
  uiLanguage = resolveLanguage(code);
  if (companionSettingsStore) await companionSettingsStore.setLanguage(uiLanguage);
  if (tray) {
    tray.setToolTip(desktopUiString("desktop.tray.title", uiLanguage));
    tray.setContextMenu(buildTrayMenu());
  }
  pushView();
}

function buildTrayMenu() {
  const languageSubmenu = trayLanguageLabels().map((entry) => ({
    label: entry.label,
    type: "radio",
    checked: entry.code === uiLanguage,
    click: () => {
      void setUiLanguage(entry.code);
    },
  }));
  return Menu.buildFromTemplate([
    { label: "Mostrar Kort", click: () => showMainWindow() },
    { label: "Ocultar", click: () => hideMainWindow() },
    { label: "Regresar a casa", click: () => userReturnHomeFromShell() },
    {
      label: desktopUiString("desktop.settings.language", uiLanguage),
      submenu: languageSubmenu,
    },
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
  const icon = resolveTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip(desktopUiString("desktop.tray.title", uiLanguage));
  tray.setContextMenu(buildTrayMenu());
  tray.on("double-click", () => showMainWindow());
}

async function createWindow() {
  await initController();
  mainWindow = new BrowserWindow({
    width: WINDOW_W,
    height: WINDOW_H,
    icon: resolveWindowIcon(),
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
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  await mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  ensureTray();
  showMainWindow();
  pushView();
}

function registerIpc() {
  ipcMain.handle("kort:getState", (event) => {
    assertTrustedIpcSender(event);
    return controller?.getView() ?? null;
  });
  ipcMain.handle("kort:dragStart", (event) => {
    assertTrustedIpcSender(event);
    controller?.onDragStart();
    return true;
  });
  ipcMain.handle("kort:dragDelta", (event, { dx, dy }) => {
    assertTrustedIpcSender(event);
    controller?.onDragDelta(dx, dy);
    syncWindowToCompanion();
    pushView();
    return controller?.companion.position.getPosition();
  });
  ipcMain.handle("kort:dragEnd", (event) => {
    assertTrustedIpcSender(event);
    controller?.onDragEnd();
    return true;
  });
  ipcMain.handle("kort:returnHome", (event) => {
    assertTrustedIpcSender(event);
    const r = controller?.returnHome();
    startReturnHomeLoop();
    pushView();
    return r;
  });
  ipcMain.handle("kort:sendMessage", async (event, text) => {
    assertTrustedIpcSender(event);
    if (controller?.isSendInFlight?.()) {
      return { ok: false, reason: "send_in_flight" };
    }
    pushView();
    const r = await controller?.sendQuickReply(text);
    syncWindowToCompanion();
    pushView();
    return r;
  });
  ipcMain.handle("kort:approveMission", async (event, missionId) => {
    assertTrustedIpcSender(event);
    const r = await controller?.approvePendingMission(missionId ?? null);
    syncWindowToCompanion();
    pushView();
    return r;
  });
  ipcMain.handle("kort:cancelMission", async (event, missionId) => {
    assertTrustedIpcSender(event);
    const r = await controller?.cancelPendingMission(missionId ?? null);
    syncWindowToCompanion();
    pushView();
    return r;
  });
  ipcMain.handle("kort:setLanguage", async (event, code) => {
    assertTrustedIpcSender(event);
    await setUiLanguage(code);
    return uiLanguage;
  });
  ipcMain.handle("kort:dismiss", (event) => {
    assertTrustedIpcSender(event);
    const r = controller?.dismissUi();
    if (controller?.companion.getState() === "regreso") startReturnHomeLoop();
    pushView();
    return r;
  });
  ipcMain.handle("kort:setAlwaysOnTop", (event, enabled) => {
    assertTrustedIpcSender(event);
    config = { ...config, alwaysOnTop: Boolean(enabled) };
    mainWindow?.setAlwaysOnTop(config.alwaysOnTop, "floating");
    pushView();
    return config.alwaysOnTop;
  });
  ipcMain.handle("kort:setClickThrough", (event, enabled) => {
    assertTrustedIpcSender(event);
    clickThroughEnabled = Boolean(enabled);
    if (!clickThroughEnabled) mainWindow?.setIgnoreMouseEvents(false);
    pushView();
    return clickThroughEnabled;
  });
  ipcMain.on("kort:pointer", (event, { x, y }) => {
    if (event.senderFrame?.url !== mainWindow?.webContents.mainFrame.url) return;
    updateClickThroughAt(x, y);
  });
  ipcMain.on("kort:interactive", (event) => {
    if (event.senderFrame?.url !== mainWindow?.webContents.mainFrame.url) return;
    ensureWindowInteractive();
  });
  ipcMain.handle("kort:toggleBubbleDetail", (event) => {
    assertTrustedIpcSender(event);
    const r = controller?.toggleBubbleDetail();
    pushView();
    return r;
  });
  ipcMain.handle("kort:setSilentMode", (event, enabled) => {
    assertTrustedIpcSender(event);
    if (enabled) controller?.silenceNotifications(Date.now() + 3600_000);
    else controller?.clearSilentMode();
    pushView();
    return controller?.companion.bubbles.silentMode ?? false;
  });
  ipcMain.handle("kort:receiveDocument", (event, meta) => {
    assertTrustedIpcSender(event);
    const r = controller?.receiveDocument(meta ?? {});
    if (controller?.companion.getState() === "pensamiento") {
      /* usuario puede revisar antes de harness */
    }
    pushView();
    return r;
  });
  ipcMain.handle("kort:voicePushStart", (event) => {
    assertTrustedIpcSender(event);
    const ok = voiceBridge?.pushToTalkStart() ?? false;
    if (ok) {
      controller?.companion.onUserAttention();
      pushView();
    }
    return { ok };
  });
  ipcMain.handle("kort:voicePushEnd", async (event, payload) => {
    assertTrustedIpcSender(event);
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

function registerKortAssetProtocol() {
  protocol.handle("kort-asset", async (request) => {
    try {
      const fileUrl = await kortAssetRequestToFileUrl(request.url);
      return net.fetch(fileUrl);
    } catch {
      return new Response("Not Found", { status: 404, statusText: "Not Found" });
    }
  });
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  registerKortAssetProtocol();
  registerIpc();
  if (app.isPackaged) {
    const supervised = await ensureKortServeSupervised(config, { execPath: process.execPath });
    if (supervised.started) {
      kortServeChild = supervised.child;
    }
  }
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
  if (missionPollTimer) clearInterval(missionPollTimer);
  if (returnHomeTimer) clearInterval(returnHomeTimer);
  if (appearanceTimer) clearInterval(appearanceTimer);
  if (kortServeChild) {
    stopKortServeSupervisor(kortServeChild);
    kortServeChild = null;
  }
  voiceBridge = null;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && !config.closeToTray) app.quit();
});

export { ROOT };