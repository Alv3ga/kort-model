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
import { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, protocol, net, globalShortcut, powerMonitor, dialog } from "electron";
import { kortAssetRequestToFileUrl } from "../lib/kort-asset-protocol.mjs";
import { TRAY_ICON_DATA_URL } from "./tray-icon.mjs";
import { createCompanionController } from "../lib/companion-controller.mjs";
import { loadDesktopConfig } from "../lib/desktop-config.mjs";
import { createKortLoopbackClient } from "../lib/kort-loopback-client.mjs";
import { createKortStateStream } from "../lib/kort-state-stream.mjs";
import { createSettingsStore } from "../lib/persist-settings.mjs";
import { computeInteractiveRegions, pointInRegions } from "../lib/placeholder-visual.mjs";
import { resolveAvatarAssetBundle, spriteIdForCompanionState } from "../lib/avatar-assets.mjs";
import { createVoiceDesktopBridge } from "../lib/voice-desktop-bridge.mjs";
import { createAnnotationOverlay } from "./annotation-overlay.mjs";
import { desktopUiString, trayLanguageLabels } from "../lib/i18n-ui.mjs";
import {
  computeWindowPlacement,
  DESKTOP_WINDOW_SIZE,
} from "../lib/window-geometry.mjs";
import {
  persistablePresence,
  resolvePresencePlacement,
} from "../lib/presence-policy.mjs";
import { createPresenceStore } from "../lib/presence-store.mjs";
import { intakeDesktopDocument } from "../lib/desktop-document-intake.mjs";

const { resolveMonitorWorkArea } = await importKort("src/desktop-companion/position.mjs");
const { resolveLanguage } = await importKort("src/i18n/index.mjs");
const { createUiaReader } = await importKort("src/desktop-guide/uia-reader.mjs");
const { createGuideStopController } = await importKort("src/desktop-guide/stop-controller.mjs");
const { resolveRagRoots } = await importKort("src/runtime/daily-capabilities.mjs");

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
let annotationOverlay = null;
let guideStop = null;
let uiaReader = null;
let lastMicActive = false;
let appQuitting = false;
/** @type {import("node:child_process").ChildProcess | null} */
let kortServeChild = null;
let companionSettingsStore = null;
let uiLanguage = "es";
let kortLoopback = null;
let presenceStore = null;
let presenceSettings = { mode: "primary", allowActiveMonitor: false, displayId: null, position: null };
let presenceSurface = "silent";
let expandedWindow = null;
let kortStateStream = null;

function notifyKortState(accion, extra = {}) {
  if (!kortLoopback?.applyKortAction) return;
  void kortLoopback.applyKortAction(accion, extra).catch(() => {});
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function assertTrustedIpcSender(event) {
  const frame = event.senderFrame;
  const allowed = [mainWindow, expandedWindow]
    .filter((win) => win && !win.isDestroyed())
    .map((win) => win.webContents.mainFrame?.url)
    .filter(Boolean);
  if (!frame || !allowed.includes(frame.url)) {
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
  const primaryId = screen.getPrimaryDisplay()?.id;
  return screen.getAllDisplays().map((d, index) => ({
    index,
    id: d.id,
    primary: d.id === primaryId,
    scaleFactor: d.scaleFactor,
    x: d.bounds.x,
    y: d.bounds.y,
    width: d.bounds.width,
    height: d.bounds.height,
    bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height },
    workArea: {
      x: d.workArea.x,
      y: d.workArea.y,
      width: d.workArea.width,
      height: d.workArea.height,
    },
  }));
}

function currentPresencePlacement() {
  const monitors = monitorsFromElectron();
  const cursorPoint = screen.getCursorScreenPoint();
  return resolvePresencePlacement({
    mode: presenceSettings.mode,
    displays: monitors,
    saved: presenceSettings,
    cursorPoint,
    allowActiveMonitor: presenceSettings.allowActiveMonitor === true,
    size: { width: 96, height: 120 },
    anchor: {
      corner: presenceSettings.corner ?? "bottom-right",
      marginPx: presenceSettings.marginPx ?? 16,
    },
  });
}

function resolveCompanionWorkArea() {
  if (!controller) {
    return { x: 0, y: 0, width: 1920, height: 1040 };
  }
  return currentPresencePlacement().workArea;
}

function computePlacementFromController() {
  const pos = controller.companion.position.getPosition();
  const workArea = resolveCompanionWorkArea();
  return computeWindowPlacement(pos, workArea);
}

function buildDesktopView() {
  if (!controller) return null;
  controller.setViewExtras({
    avatarSpriteId: spriteIdForCompanionState(controller.companion.getState()),
    appearanceProgress: controller.companion.getAppearanceProgress(),
  });
  const view = controller.getView();
  const placement = computePlacementFromController();
  lastLayoutOffset = placement.layoutOffset;
  return {
    ...view,
    runtimeMotion: kortStateStream?.getView() ?? { connection: "connecting", state: null, sequence: 0 },
    presence: presenceSurface,
    presencePolicy: { ...presenceSettings },
    windowLayout: {
      layoutOffset: placement.layoutOffset,
      windowBounds: placement.bounds,
    },
    micActive: lastMicActive === true && voiceBridge?.getMicStatus?.().micActive === true,
    voice: voiceBridge?.getMicStatus?.() ?? { micActive: false, localOnly: true },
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
  };
}

function pushView() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  const view = buildDesktopView();
  if (view) mainWindow.webContents.send("kort:view", view);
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
    { presence: presenceSurface },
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

  presenceStore = createPresenceStore();
  presenceSettings = await presenceStore.load();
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
  kortLoopback = kortClient;
  kortStateStream?.close();
  kortStateStream = createKortStateStream({
    baseUrl: config.kortBaseUrl,
    readCredential: readKortCredential,
    onUpdate: () => {
      pushView();
      if (tray) tray.setContextMenu(buildTrayMenu());
    },
  });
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
  applyPresencePlacement({ snapHome: presenceSettings.mode !== "fixed" });
  voiceBridge = createVoiceDesktopBridge({
    useMocks: process.env.KORT_VOICE_MOCKS === "1",
    privacy: { localOnly: true, allowCloudAudio: false },
  });
  uiaReader = createUiaReader({
    mode: process.platform === "win32" ? "native" : "fixture",
  });
  annotationOverlay = createAnnotationOverlay({ BrowserWindow });
  guideStop = createGuideStopController({ overlay: annotationOverlay });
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

function showMainWindow({ activate = false } = {}) {
  if (!mainWindow) return;
  mainWindow.show();
  if (activate) {
    presenceSurface = "compact";
    mainWindow.focus();
  }
  pushView();
}

async function persistPresenceFromCompanion() {
  if (!controller || !presenceStore) return;
  const pos = controller.companion.position.getPosition();
  const placement = currentPresencePlacement();
  presenceSettings = persistablePresence({
    ...placement,
    position: pos,
    display: placement.display,
  }, presenceSettings);
  presenceSettings.position = { x: pos.x, y: pos.y };
  await presenceStore.save(presenceSettings);
}

function applyPresencePlacement({ snapHome = false } = {}) {
  if (!controller) return;
  const monitors = monitorsFromElectron();
  controller.companion.position.setMonitors(monitors);
  const placement = currentPresencePlacement();
  const index = monitors.findIndex((m) => String(m.id) === String(placement.display.id));
  controller.companion.position.setHomeAnchor({
    monitorIndex: index >= 0 ? index : 0,
    corner: presenceSettings.corner ?? "bottom-right",
    marginPx: presenceSettings.marginPx ?? 16,
  });
  if (presenceSettings.mode === "fixed" && presenceSettings.position && !snapHome) {
    controller.companion.position.moveTo(placement.position.x, placement.position.y);
  } else if (snapHome || presenceSettings.mode !== "fixed") {
    if (presenceSettings.mode === "contextual" || presenceSettings.mode === "active") {
      controller.companion.position.moveTo(placement.position.x, placement.position.y);
    } else {
      controller.companion.position.snapToHome();
    }
  }
  syncWindowToCompanion();
}

async function openExpandedSpace() {
  if (expandedWindow && !expandedWindow.isDestroyed()) {
    expandedWindow.show();
    return { ok: true };
  }
  expandedWindow = new BrowserWindow({
    width: 760,
    height: 540,
    minWidth: 640,
    minHeight: 420,
    title: "Kort",
    autoHideMenuBar: true,
    backgroundColor: "#f7f5eb",
    webPreferences: {
      preload: path.join(__dirname, "preload-expanded.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  expandedWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  expandedWindow.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  expandedWindow.on("closed", () => {
    expandedWindow = null;
  });
  await expandedWindow.loadFile(path.join(__dirname, "../renderer/expanded.html"));
  return { ok: true };
}

async function buildExpandedSnapshot() {
  const runtime = kortStateStream?.getView() ?? { connection: "disconnected", state: null };
  const session = kortLoopback ? await kortLoopback.recentSession().catch(() => ({ ok: false, body: {} })) : { ok: false, body: {} };
  const memory = kortLoopback ? await kortLoopback.exportMemory().catch(() => ({ ok: false, body: {} })) : { ok: false, body: {} };
  const founder = kortLoopback ? await kortLoopback.directorStatus().catch(() => ({ ok: false, body: {} })) : { ok: false, body: {} };
  const capabilities = kortLoopback ? await kortLoopback.listCapabilities().catch(() => ({ ok: false, body: {} })) : { ok: false, body: {} };
  const connectors = kortLoopback ? await kortLoopback.listPersonalConnectors().catch(() => ({ ok: false, body: {} })) : { ok: false, body: {} };
  const personalEvents = kortLoopback ? await kortLoopback.listPersonalEvents().catch(() => ({ ok: false, body: {} })) : { ok: false, body: {} };
  const knowledge = kortLoopback ? await kortLoopback.listKnowledgeLibrary().catch(() => ({ ok: false, body: {} })) : { ok: false, body: {} };
  const followUps = kortLoopback ? await kortLoopback.listFollowUps().catch(() => ({ ok: false, body: {} })) : { ok: false, body: {} };
  const subscriptions = kortLoopback ? await kortLoopback.listSubscriptions().catch(() => ({ ok: false, body: {} })) : { ok: false, body: {} };
  const memories = Array.isArray(memory.body?.memories) ? memory.body.memories : [];
  return {
    simulated: config.dataMode === "synthetic",
    visualIdentityStatus: "PENDING_HUMAN_APPROVAL",
    runtime,
    conversation: session.body?.mensajes ?? [],
    memory: memories.slice(0, 40).map((item) => ({
      id: item.id ?? null,
      valor: typeof item.valor === "string" ? item.valor.slice(0, 240) : null,
      origen: item.origen ?? null,
    })),
    founder: founder.body ?? { disponible: false },
    capabilities: capabilities.body ?? {},
    connectors: connectors.body ?? { conectores: [] },
    personalEvents: personalEvents.body ?? { events: [] },
    knowledge: knowledge.body ?? { folders: [] },
    followUps: followUps.body ?? { followUps: [] },
    subscriptions: subscriptions.body ?? { recommendations: [] },
    presence: { ...presenceSettings },
    language: uiLanguage,
  };
}

function hideMainWindow() {
  mainWindow?.hide();
}

async function userLeaveHouseFromShell() {
  const current = kortStateStream?.getView();
  if (config.dataMode !== "synthetic" || current?.connection !== "connected" || current.state?.state !== "reposo" ||
      current.state?.noMolestar || !current.state?.canInterrupt || !kortLoopback) return { ok: false };
  try {
    const response = await kortLoopback.applyKortAction("salida_casa");
    return { ok: response.ok && response.body?.ok === true };
  } catch { return { ok: false }; }
}

async function userRecoverAfterReturn() {
  const current = kortStateStream?.getView();
  if (config.dataMode !== "synthetic" || current?.connection !== "connected" || current.state?.state !== "regreso" ||
      !current.state?.canInterrupt || !kortLoopback) return { ok: false };
  try {
    const response = await kortLoopback.applyKortAction("recuperacion");
    return { ok: response.ok && response.body?.ok === true };
  } catch { return { ok: false }; }
}

async function userReturnHomeFromShell() {
  const current = kortStateStream?.getView();
  if (config.dataMode !== "synthetic" || current?.connection !== "connected" || !current.state?.canInterrupt ||
      !["reposo", "conversacion", "revelacion"].includes(current.state?.state) || !kortLoopback) {
    return { ok: false, reason: "runtime_no_disponible_o_ocupado" };
  }
  try {
    const response = await kortLoopback.applyKortAction("regreso");
    if (!response.ok || response.body?.ok !== true) return { ok: false };
  } catch { return { ok: false }; }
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
  const runtime = kortStateStream?.getView();
  const canAct = config.dataMode === "synthetic" && runtime?.connection === "connected" &&
    runtime.state?.canInterrupt && !runtime.state?.noMolestar;
  const languageSubmenu = trayLanguageLabels().map((entry) => ({
    label: entry.label,
    type: "radio",
    checked: entry.code === uiLanguage,
    click: () => {
      void setUiLanguage(entry.code);
    },
  }));
  return Menu.buildFromTemplate([
    { label: "Mostrar Kort", click: () => showMainWindow({ activate: true }) },
    { label: "Ocultar", click: () => hideMainWindow() },
    { label: "Salir de casa", enabled: Boolean(canAct && runtime.state.state === "reposo"), click: () => void userLeaveHouseFromShell() },
    { label: "Recuperar tras regreso", enabled: Boolean(canAct && runtime.state.state === "regreso"), click: () => void userRecoverAfterReturn() },
    { label: "Regresar a casa", enabled: Boolean(canAct && ["reposo", "conversacion", "revelacion"].includes(runtime.state.state)), click: () => void userReturnHomeFromShell() },
    { label: "Mostrar en barra de tareas", type: "checkbox", checked: !config.skipTaskbar,
      click: (item) => {
        config = { ...config, skipTaskbar: !item.checked };
        mainWindow?.setSkipTaskbar(!item.checked);
      } },
    { label: "Siempre visible", type: "checkbox", checked: config.alwaysOnTop,
      click: (item) => {
        config = { ...config, alwaysOnTop: item.checked };
        mainWindow?.setAlwaysOnTop(item.checked, "floating");
        pushView();
      } },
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
  tray.on("double-click", () => showMainWindow({ activate: true }));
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
    releaseDesktopMicrophone("window_close");
    if (config.closeToTray && !appQuitting) {
      event.preventDefault();
      hideMainWindow();
    }
  });
  mainWindow.on("closed", () => {
    releaseDesktopMicrophone("window_closed");
  });
  syncWindowToCompanion();
  mainWindow.setAlwaysOnTop(config.alwaysOnTop, "floating");
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  await mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  kortStateStream?.start();
  ensureTray();
  showMainWindow();
  pushView();
}

function registerIpc() {
  ipcMain.handle("kort:getState", (event) => {
    assertTrustedIpcSender(event);
    return buildDesktopView();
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
  ipcMain.handle("kort:dragEnd", async (event) => {
    assertTrustedIpcSender(event);
    controller?.onDragEnd();
    if (controller) {
      presenceSettings = {
        ...presenceSettings,
        mode: presenceSettings.mode === "primary" ? "fixed" : presenceSettings.mode,
        position: controller.companion.position.getPosition(),
      };
      await persistPresenceFromCompanion();
    }
    return true;
  });
  ipcMain.handle("kort:returnHome", (event) => {
    assertTrustedIpcSender(event);
    return userReturnHomeFromShell();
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
    if (enabled) {
      controller?.silenceNotifications(Date.now() + 3600_000);
      notifyKortState("silencio");
    } else {
      controller?.clearSilentMode();
      notifyKortState("recuperacion");
    }
    pushView();
    return controller?.companion.bubbles.silentMode ?? false;
  });
  ipcMain.handle("kort:receiveDocument", async (event, meta) => {
    assertTrustedIpcSender(event);
    const authorizedRoots = resolveRagRoots(resolveKortHome(), process.env);
    const documentAnalysis = await intakeDesktopDocument(meta ?? {}, { authorizedRoots });
    const r = controller?.receiveDocument({
      ...(meta ?? {}),
      analysis: documentAnalysis.ok ? documentAnalysis : null,
    });
    if (controller?.companion.getState() === "pensamiento") {
      /* usuario puede revisar antes de harness */
    }
    pushView();
    return { ...(r ?? {}), documentAnalysis };
  });
  ipcMain.handle("kort:voicePushStart", (event) => {
    assertTrustedIpcSender(event);
    const speaking = voiceBridge?.session?.getState?.() === "speaking";
    if (speaking) {
      voiceBridge?.bargeIn({ resume: "listening" });
      lastMicActive = voiceBridge?.getMicStatus?.().micActive === true;
      mainWindow?.webContents.send("kort:mic-release", { reason: "barge_in", micActive: false });
      notifyKortState("barge_in");
    }
    const ok = voiceBridge?.pushToTalkStart() ?? false;
    lastMicActive = ok === true && voiceBridge?.getMicStatus?.().micActive === true;
    if (ok) {
      controller?.companion.onUserAttention();
      notifyKortState("voz_ptt");
      pushView();
    }
    return { ok, micActive: lastMicActive, localOnly: true };
  });
  ipcMain.handle("kort:voicePushEnd", async (event, payload) => {
    assertTrustedIpcSender(event);
    releaseDesktopMicrophone("ptt_end");
    const bytes = payload?.audio ? new Uint8Array(payload.audio) : new Uint8Array(0);
    notifyKortState("voz_pensar");
    const utter = await voiceBridge?.completeUtterance(bytes, { alreadyListening: true });
    lastMicActive = false;
    if (!utter?.ok) {
      notifyKortState("error", { message: utter?.reason ?? "voz_fallida" });
      pushView();
      return utter ?? { ok: false, micActive: false };
    }
    notifyKortState("voz_hablar");
    if (utter.routed?.kind === "operating_mode") {
      controller?.companion.presentReply(utter.routed.text ?? utter.text);
      pushView();
      return { ...utter, micActive: false };
    }
    await controller?.sendQuickReply(utter.text, { via: "voice" });
    pushView();
    return { ...utter, micActive: false };
  });
  ipcMain.handle("kort:voicePushCancel", (event) => {
    assertTrustedIpcSender(event);
    voiceBridge?.pushToTalkCancel();
    releaseDesktopMicrophone("ptt_cancel");
    notifyKortState("recuperacion");
    pushView();
    return { ok: true, micActive: false };
  });
  ipcMain.handle("kort:voiceBargeIn", (event) => {
    assertTrustedIpcSender(event);
    const result = voiceBridge?.bargeIn({ resume: "idle" }) ?? { ok: false };
    releaseDesktopMicrophone("barge_in");
    notifyKortState("barge_in");
    pushView();
    return { ...result, micActive: false };
  });
  ipcMain.on("kort:micState", (event, payload) => {
    if (event.senderFrame?.url !== mainWindow?.webContents.mainFrame.url) return;
    lastMicActive = payload?.micActive === true && voiceBridge?.session?.isMicrophoneOpen?.() === true;
    if (payload?.micActive !== true) lastMicActive = false;
  });
  ipcMain.on("kort:escape", (event) => {
    if (event.senderFrame?.url !== mainWindow?.webContents.mainFrame.url) return;
    const note = guideStop?.noteEscape?.();
    if (note?.stopped) applyGuideStop("double_escape");
  });
  ipcMain.handle("kort:guideStop", (event) => {
    assertTrustedIpcSender(event);
    return applyGuideStop("STOP");
  });
  ipcMain.handle("kort:activatePresence", (event) => {
    assertTrustedIpcSender(event);
    presenceSurface = "compact";
    pushView();
    return { ok: true, presence: presenceSurface };
  });
  ipcMain.handle("kort:deactivatePresence", (event) => {
    assertTrustedIpcSender(event);
    presenceSurface = "silent";
    pushView();
    return { ok: true, presence: presenceSurface };
  });
  ipcMain.handle("kort:openExpandedSpace", async (event) => {
    assertTrustedIpcSender(event);
    presenceSurface = "compact";
    pushView();
    return openExpandedSpace();
  });
  ipcMain.handle("kort:closeExpandedSpace", (event) => {
    assertTrustedIpcSender(event);
    expandedWindow?.close();
    return { ok: true };
  });
  ipcMain.handle("kort:expandedSnapshot", async (event) => {
    assertTrustedIpcSender(event);
    return buildExpandedSnapshot();
  });
  ipcMain.handle("kort:searchDocuments", async (event, consulta, extra) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, citas: [], motivo: "runtime_no_disponible" };
    return kortLoopback.searchDocuments(String(consulta ?? ""), extra ?? {});
  });
  ipcMain.handle("kort:authorizeLocalFolder", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    const picked = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, motivo: "cancelado" };
    return kortLoopback.authorizeKnowledgeFolder({
      ...(payload ?? {}),
      ruta: picked.filePaths[0]
    });
  });
  ipcMain.handle("kort:assignKnowledgeProject", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.assignKnowledgeProject(payload ?? {});
  });
  ipcMain.handle("kort:analyzeKnowledgeDocument", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.analyzeKnowledgeDocument(payload ?? {});
  });
  ipcMain.handle("kort:prepareFounderDelegation", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.prepareFounderDelegation(payload ?? {});
  });
  ipcMain.handle("kort:pauseFollowUp", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.pauseFollowUp(payload ?? {});
  });
  ipcMain.handle("kort:resumeFollowUp", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.resumeFollowUp(payload ?? {});
  });
  ipcMain.handle("kort:deleteFollowUp", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.deleteFollowUp(payload ?? {});
  });
  ipcMain.handle("kort:listKnowledgeLibrary", async (event) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, folders: [] };
    return kortLoopback.listKnowledgeLibrary();
  });
  ipcMain.handle("kort:revokeKnowledgeFolder", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.revokeKnowledgeFolder(payload ?? {});
  });
  ipcMain.handle("kort:prepareKnowledgePackage", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.prepareKnowledgePackage(payload ?? {});
  });
  ipcMain.handle("kort:authorizeKnowledgePackage", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.authorizeKnowledgePackage(payload ?? {});
  });
  ipcMain.handle("kort:revokeConnectors", async (event) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.revokePersonalConnectors();
  });
  ipcMain.handle("kort:decideEvent", async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!kortLoopback) return { ok: false, motivo: "runtime_no_disponible" };
    return kortLoopback.decidePersonalEvent(payload ?? {});
  });
  ipcMain.handle("kort:setPresenceMode", async (event, mode) => {
    assertTrustedIpcSender(event);
    presenceSettings = { ...presenceSettings, mode };
    if (presenceStore) await presenceStore.save(presenceSettings);
    applyPresencePlacement({ snapHome: mode !== "fixed" });
    pushView();
    return presenceSettings;
  });
  ipcMain.handle("kort:uiaRead", async (event) => {
    assertTrustedIpcSender(event);
    notifyKortState("uia_guia");
    return uiaReader?.readTree() ?? null;
  });
  ipcMain.handle("kort:overlayShow", (event, payload) => {
    assertTrustedIpcSender(event);
    if (guideStop?.isStopped?.()) return { ok: false, reason: "stopped" };
    const annotation = annotationOverlay?.show(payload ?? {});
    return { ok: true, annotation };
  });
}

function releaseDesktopMicrophone(reason) {
  lastMicActive = false;
  if (reason === "window_close" || reason === "window_closed" || reason === "guide_stop" || reason === "error") {
    voiceBridge?.reset?.();
  }
  mainWindow?.webContents.send("kort:mic-release", { reason, micActive: false });
}

function applyGuideStop(reason) {
  const result = guideStop?.signalStop?.(reason) ?? { ok: true, elapsedMs: 0 };
  annotationOverlay?.clear(reason);
  voiceBridge?.bargeIn({ resume: "idle" });
  notifyKortState("stop", { reason, sourceEvent: reason === "double_escape" ? "double_escape" : "stop_button" });
  releaseDesktopMicrophone("guide_stop");
  mainWindow?.webContents.send("kort:guide-stop", { reason, micActive: false });
  pushView();
  return result;
}

function onDisplayMetricsChanged() {
  if (!controller) return;
  applyPresencePlacement({ snapHome: false });
  pushView();
}

app.on("second-instance", () => {
  showMainWindow({ activate: true });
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
  try {
    globalShortcut.register("CommandOrControl+Shift+K", () => showMainWindow({ activate: true }));
    globalShortcut.register("CommandOrControl+Alt+Escape", () => {
      applyGuideStop("ctrl_alt_escape");
    });
  } catch {
    /* el atajo puede no estar disponible en CI sin display */
  }
  screen.on("display-metrics-changed", onDisplayMetricsChanged);
  screen.on("display-added", onDisplayMetricsChanged);
  screen.on("display-removed", onDisplayMetricsChanged);
  try {
    powerMonitor.on("resume", onDisplayMetricsChanged);
  } catch {
    /* powerMonitor puede no estar disponible en CI sin escritorio */
  }
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showMainWindow({ activate: true });
  });
});

app.on("before-quit", () => {
  appQuitting = true;
  kortStateStream?.close();
  if (personalSyncTimer) clearInterval(personalSyncTimer);
  if (missionPollTimer) clearInterval(missionPollTimer);
  if (returnHomeTimer) clearInterval(returnHomeTimer);
  if (appearanceTimer) clearInterval(appearanceTimer);
  if (kortServeChild) {
    stopKortServeSupervisor(kortServeChild);
    kortServeChild = null;
  }
  voiceBridge = null;
  annotationOverlay?.destroy?.();
  annotationOverlay = null;
  try {
    globalShortcut.unregisterAll();
  } catch {
    /* sin atajos registrados */
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && !config.closeToTray) app.quit();
});

export { ROOT };