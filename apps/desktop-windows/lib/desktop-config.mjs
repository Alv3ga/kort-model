import { DEFAULT_OLLAMA_ENDPOINT } from "../../../src/model-provider.mjs";

const BOOL_TRUE = new Set(["1", "true", "yes", "on"]);

function envBool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return BOOL_TRUE.has(String(raw).toLowerCase());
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
  const ollamaEndpoint = env.KORT_DESKTOP_OLLAMA_ENDPOINT || DEFAULT_OLLAMA_ENDPOINT;
  const kortPort = envInt("KORT_DESKTOP_KORT_PORT", 8794);
  const kortHost = "127.0.0.1";
  const alwaysOnTop = envBool("KORT_DESKTOP_ALWAYS_ON_TOP", false);
  const clickThroughDefault = envBool("KORT_DESKTOP_CLICK_THROUGH", true);
  const reducedMotion = envBool("KORT_DESKTOP_REDUCED_MOTION", false);
  return {
    model,
    ollamaEndpoint,
    kortBaseUrl: `http://${kortHost}:${kortPort}`,
    kortPort,
    alwaysOnTop,
    clickThroughDefault,
    reducedMotion,
    visualIdentityStatus: "PENDING_HUMAN_APPROVAL",
  };
}

export function withModel(config, model) {
  if (!model || typeof model !== "string") return { ...config };
  return { ...config, model: model.trim() };
}