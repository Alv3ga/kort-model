/**
 * Enrutador local diario: qwen3.5:4b por defecto y qwen3:8b solo bajo demanda.
 * En 8 GB VRAM nunca hay carga concurrente de ambos modelos.
 */

import { DEFAULT_KEEP_ALIVE, assertKeepAlive, assertLoopback } from "../ollama-client.mjs";

export const DAILY_LOCAL_MODEL = "qwen3.5:4b";
export const ON_DEMAND_LOCAL_MODEL = "qwen3:8b";
export const VRAM_BUDGET_MB = 8192;
export const DEFAULT_THINK = false;

export const COMPLEX_LOCAL_MODEL = "qwen3.5:9b";
export const EUROPEAN_LOCAL_MODEL = "ministral-3:8b";
export const VISION_LOCAL_MODEL = "gemma3:4b";

export const LOCAL_MODEL_PROFILES = Object.freeze({
  "qwen3.5:4b": Object.freeze({
    id: "qwen3.5:4b",
    role: "daily",
    capabilities: Object.freeze(["vision", "completion", "tools"]),
    vramMb: 3300,
    thinkDefault: false
  }),
  "qwen3:8b": Object.freeze({
    id: "qwen3:8b",
    role: "on-demand",
    capabilities: Object.freeze(["completion", "tools"]),
    vramMb: 7200,
    thinkDefault: false
  }),
  "qwen3.5:9b": Object.freeze({
    id: "qwen3.5:9b",
    role: "complex_on_demand",
    capabilities: Object.freeze(["completion", "tools"]),
    vramMb: 7100,
    thinkDefault: false
  }),
  "ministral-3:8b": Object.freeze({
    id: "ministral-3:8b",
    role: "european_alternative",
    capabilities: Object.freeze(["completion", "tools"]),
    vramMb: 7100,
    thinkDefault: false
  }),
  "gemma3:4b": Object.freeze({
    id: "gemma3:4b",
    role: "specialized_vision_on_demand",
    capabilities: Object.freeze(["vision", "ocr"]),
    vramMb: 4800,
    thinkDefault: false
  })
});

const EXPLICIT_8B =
  /\b(?:qwen3:8b|usa(?:r)?\s+(?:el\s+)?(?:modelo\s+)?(?:grande|8b)|razonamiento largo|memoria longitudinal compleja|bajo demanda)\b/i;

export function modelProfile(name) {
  return LOCAL_MODEL_PROFILES[name] ?? null;
}

export function estimateVramMb(models) {
  return [...new Set(models)].reduce((total, name) => {
    const profile = modelProfile(name);
    return total + (profile?.vramMb ?? 0);
  }, 0);
}

export function assertVramBudget(residentModels, { budgetMb = VRAM_BUDGET_MB } = {}) {
  const unique = [...new Set(residentModels.filter(Boolean))];
  if (unique.length > 1) {
    const error = new Error("Carga concurrente de modelos prohibida en 8 GB VRAM");
    error.code = "VRAM_CONCURRENT_FORBIDDEN";
    throw error;
  }
  const used = estimateVramMb(unique);
  if (used > budgetMb) {
    const error = new Error(`Presupuesto VRAM excedido: ${used} MB > ${budgetMb} MB`);
    error.code = "VRAM_BUDGET_EXCEEDED";
    throw error;
  }
  return { usedMb: used, budgetMb, resident: unique, concurrent: false };
}

export function isExplicitOnDemandRequest(text, options = {}) {
  if (options.demand8b === true) return true;
  if (options.model === ON_DEMAND_LOCAL_MODEL) return true;
  if (options.reason === "long-reasoning" || options.reason === "complex-longitudinal") return true;
  return EXPLICIT_8B.test(String(text ?? ""));
}

/**
 * Elige el modelo. 8B solo si hay demanda explícita. Nunca planifica ambos residentes.
 */
export function routeLocalModel({
  text = "",
  installed = null,
  demand8b = false,
  model = null,
  reason = null,
  resident = [],
  budgetMb = VRAM_BUDGET_MB
} = {}) {
  const names = installed
    ? installed instanceof Set
      ? installed
      : new Set(installed)
    : null;
  const wants8b = isExplicitOnDemandRequest(text, { demand8b, model, reason });
  const requested = model && LOCAL_MODEL_PROFILES[model] ? model : null;
  let target = requested ?? (wants8b ? ON_DEMAND_LOCAL_MODEL : DAILY_LOCAL_MODEL);

  if (names && !names.has(target)) {
    if (target === ON_DEMAND_LOCAL_MODEL) {
      const error = new Error("qwen3:8b no está instalado; la demanda explícita no degrada en silencio");
      error.code = "ON_DEMAND_MODEL_MISSING";
      throw error;
    }
    if (target !== DAILY_LOCAL_MODEL && names.has(DAILY_LOCAL_MODEL)) {
      target = DAILY_LOCAL_MODEL;
    } else if (!names.has(DAILY_LOCAL_MODEL)) {
      const error = new Error("qwen3.5:4b no está instalado");
      error.code = "DAILY_MODEL_MISSING";
      throw error;
    }
  }

  const unload = [];
  const nextResident = [];
  for (const current of resident) {
    if (current && current !== target) unload.push(current);
  }
  nextResident.push(target);
  const vram = assertVramBudget(nextResident, { budgetMb });

  return {
    model: target,
    daily: DAILY_LOCAL_MODEL,
    onDemand: ON_DEMAND_LOCAL_MODEL,
    explicitDemand: wants8b,
    think: DEFAULT_THINK,
    capabilities: modelProfile(target)?.capabilities ?? [],
    unload,
    keepAlive: target === DAILY_LOCAL_MODEL ? DEFAULT_KEEP_ALIVE : "0",
    restoreDailyAfter: target !== DAILY_LOCAL_MODEL,
    vram,
    concurrentLoad: false
  };
}

export async function unloadOllamaModel({
  model,
  endpoint = "http://127.0.0.1:11434",
  fetchImpl = fetch
} = {}) {
  assertLoopback(endpoint);
  if (!model) throw new Error("Falta el modelo a descargar");
  const response = await fetchImpl(endpoint + "/api/generate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, prompt: "", keep_alive: 0, stream: false })
  });
  if (!response.ok) {
    const error = new Error(`No se pudo descargar ${model} de VRAM`);
    error.code = "VRAM_UNLOAD_FAILED";
    throw error;
  }
  return { unloaded: model, keepAlive: 0 };
}

/**
 * Aplica la política de residencia: descarga el otro modelo antes de cargar.
 * Si la descarga falla, fail-closed (no se carga el segundo).
 */
export async function ensureExclusiveResident({
  target,
  resident = [],
  endpoint = "http://127.0.0.1:11434",
  fetchImpl = fetch,
  budgetMb = VRAM_BUDGET_MB
} = {}) {
  const others = [...new Set(resident.filter((name) => name && name !== target))];
  for (const model of others) {
    await unloadOllamaModel({ model, endpoint, fetchImpl });
  }
  const next = [target];
  const vram = assertVramBudget(next, { budgetMb });
  return { resident: next, unloaded: others, vram, concurrentLoad: false };
}

export function describeLocalRoutingPolicy() {
  return {
    daily: DAILY_LOCAL_MODEL,
    onDemand: ON_DEMAND_LOCAL_MODEL,
    verifiedCatalog: [DAILY_LOCAL_MODEL, COMPLEX_LOCAL_MODEL, EUROPEAN_LOCAL_MODEL, VISION_LOCAL_MODEL],
    thinkDefault: DEFAULT_THINK,
    vramBudgetMb: VRAM_BUDGET_MB,
    concurrentLoad: false,
    dailyCapabilities: [...LOCAL_MODEL_PROFILES[DAILY_LOCAL_MODEL].capabilities],
    dailyVramMb: LOCAL_MODEL_PROFILES[DAILY_LOCAL_MODEL].vramMb,
    onDemandVramMb: LOCAL_MODEL_PROFILES[ON_DEMAND_LOCAL_MODEL].vramMb,
    keepAliveDaily: assertKeepAlive(DEFAULT_KEEP_ALIVE),
    keepAliveOnDemand: 0,
    guardian: "deterministic-independent"
  };
}
