import { importKort } from "./kort-runtime-resolver.mjs";

const { DEFAULT_OLLAMA_ENDPOINT } = await importKort("src/model-provider.mjs");

const BOOL_TRUE = new Set(["1", "true", "yes", "on"]);
const BOOL_FALSE = new Set(["0", "false", "no", "off"]);

function envBool(name, fallback, env = process.env) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const lower = String(raw).toLowerCase();
  if (BOOL_FALSE.has(lower)) return false;
  if (BOOL_TRUE.has(lower)) return true;
  return fallback;
}

function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) ? n : fallback;
}

/** Configuración del escritorio (solo variables de entorno; sin rutas en repo). */
export function loadDesktopConfig(env = process.env) {
  const model = env.KORT_DESKTOP_MODEL || env.KORT_MODEL || "qwen3.5:4b";
  const envB = (name, fallback) => envBool(name, fallback, env);
  const ollamaEndpoint = env.KORT_DESKTOP_OLLAMA_ENDPOINT || DEFAULT_OLLAMA_ENDPOINT;
  const kortPort = envInt("KORT_DESKTOP_KORT_PORT", 8794);
  const kortHost = "127.0.0.1";
  const alwaysOnTop = envB("KORT_DESKTOP_ALWAYS_ON_TOP", true);
  const clickThroughDefault = envB("KORT_DESKTOP_CLICK_THROUGH", true);
  const reducedMotion = envB("KORT_DESKTOP_REDUCED_MOTION", false);
  const skipTaskbar = envB("KORT_DESKTOP_SKIP_TASKBAR", false);
  const demoPersonalAlerts = envB("KORT_DESKTOP_DEMO_ALERTS", false)
    || envB("KORT_PERSONAL_DEMO_FIXTURES", false);
  const dataMode = String(env.KORT_DATA_MODE ?? "").trim() === "synthetic" ? "synthetic" : "private";
  const trayEnabled = envB("KORT_DESKTOP_TRAY", true);
  const closeToTray = envB("KORT_DESKTOP_CLOSE_TO_TRAY", true);
  return {
    model,
    ollamaEndpoint,
    kortBaseUrl: `http://${kortHost}:${kortPort}`,
    kortPort,
    alwaysOnTop,
    clickThroughDefault,
    reducedMotion,
    skipTaskbar,
    trayEnabled,
    closeToTray,
    demoPersonalAlerts,
    dataMode,
    visualIdentityStatus: "PENDING_HUMAN_APPROVAL",
  };
}

export function withModel(config, model) {
  if (!model || typeof model !== "string") return { ...config };
  return { ...config, model: model.trim() };
}