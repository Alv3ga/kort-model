import {
  DAILY_FALLBACK_MODEL,
  DAILY_PRIMARY_MODEL,
  ON_DEMAND_MODEL,
  pickModelForTier,
  resolveDailyModel,
  routeToTier
} from "./model-router.mjs";
import {
  ensureExclusiveResident,
  isExplicitOnDemandRequest,
  routeLocalModel
} from "./llm/local-model-router.mjs";
import { DEFAULT_KEEP_ALIVE, assertKeepAlive, assertLoopback, ollamaChat } from "./ollama-client.mjs";

export const DEFAULT_OLLAMA_ENDPOINT = "http://127.0.0.1:11434";

/** Quita URLs y recorta mensajes antes de mostrarlos al usuario o en pruebas. */
export function sanitizeProviderError(message) {
  const text = String(message ?? "error desconocido");
  return text.replace(/https?:\/\/[^\s]+/gi, "[redactado]").slice(0, 240);
}

/**
 * Contrato de proveedor sustituible: identidad `id`, destino acotado y `complete(messages)`.
 * El núcleo de Kort (memoria, recibos, Founder) no depende de la implementación concreta.
 */
export function createStubProvider({ id = "stub", text = "respuesta ficticia", fail = null } = {}) {
  return {
    id,
    kind: "stub",
    endpoint: "stub://local",
    async complete() {
      if (fail) throw new Error(fail);
      return text;
    }
  };
}

export function createOllamaProvider({
  model,
  endpoint = DEFAULT_OLLAMA_ENDPOINT,
  fetchImpl = fetch,
  timeoutMs = 120000,
  stream = false,
  onToken = null,
  keepAlive = DEFAULT_KEEP_ALIVE
} = {}) {
  if (!model || typeof model !== "string") throw new Error("Falta el nombre del modelo");
  assertLoopback(endpoint);
  const keep_alive = assertKeepAlive(keepAlive);
  return {
    id: `ollama:${model}`,
    kind: "ollama",
    model,
    endpoint,
    fetchImpl,
    timeoutMs,
    stream,
    onToken,
    keepAlive: keep_alive,
    async complete(messages, options = {}) {
      const useStream = options.stream ?? stream;
      const useModel = options.model ?? model;
      return ollamaChat({
        model: useModel,
        messages,
        endpoint,
        fetchImpl,
        timeoutMs,
        stream: useStream,
        onToken: options.onToken ?? onToken,
        keepAlive: options.keepAlive ?? keep_alive
      });
    }
  };
}

/**
 * Proveedor con enrutamiento local por tiers (0 determinista lo resuelve conversation).
 */
export function createRoutedOllamaProvider({
  endpoint = DEFAULT_OLLAMA_ENDPOINT,
  fetchImpl = fetch,
  timeoutMs = 120000,
  models = undefined,
  stream = false,
  keepAlive = DEFAULT_KEEP_ALIVE
} = {}) {
  assertLoopback(endpoint);
  const tierModels = models ?? undefined;
  const keep_alive = assertKeepAlive(keepAlive);
  return {
    id: "ollama:routed",
    kind: "ollama-routed",
    endpoint,
    fetchImpl,
    timeoutMs,
    stream,
    keepAlive: keep_alive,
    async complete(messages, options = {}) {
      const userText =
        [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
      const route = routeToTier(userText, { tier: options.tier });
      if (route.tier === 0) {
        throw new Error("Tier 0: sin modelo");
      }
      const local = routeLocalModel({
        text: userText,
        demand8b: options.demand8b === true,
        model: options.model ?? null
      });
      const model = options.model
        ?? (local.explicitDemand ? ON_DEMAND_MODEL : pickModelForTier(route.tier, { models: tierModels, text: userText }));
      return ollamaChat({
        model,
        messages,
        endpoint,
        fetchImpl,
        timeoutMs,
        stream: options.stream ?? stream,
        keepAlive: options.keepAlive ?? (local.explicitDemand ? 0 : keep_alive)
      });
    },
    route(text, options = {}) {
      return routeToTier(text, options);
    }
  };
}

/** Adaptador compatible con `reply({ chat })` sin acoplar el núcleo a Ollama. */
export function providerChat(provider) {
  if (!provider) return null;
  return (messages) => provider.complete(messages);
}

async function listInstalledOllamaModels(endpoint, fetchImpl) {
  const response = await fetchImpl(`${endpoint}/api/tags`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Ollama /api/tags: HTTP ${response.status}`);
  const tags = await response.json();
  return new Set((tags.models ?? []).map((item) => item.name));
}

/**
 * Enrutador activable por entorno; si el modelo Tier 2 no está instalado, hace fallback al activo.
 */
export async function createRoutedOllamaProviderWithFallback({
  endpoint = DEFAULT_OLLAMA_ENDPOINT,
  fetchImpl = fetch,
  timeoutMs = 120000,
  defaultModel,
  tier1Model = null,
  tier2Model = null,
  stream = false,
  keepAlive = DEFAULT_KEEP_ALIVE
} = {}) {
  if (!defaultModel) throw new Error("defaultModel obligatorio");
  let installed = null;
  try {
    installed = await listInstalledOllamaModels(endpoint, fetchImpl);
  } catch {
    installed = null;
  }
  const resolvedDefault = resolveDailyModel({
    requested: defaultModel === ON_DEMAND_MODEL ? DAILY_PRIMARY_MODEL : defaultModel,
    installed,
    primary: DAILY_PRIMARY_MODEL,
    fallback: DAILY_FALLBACK_MODEL
  });
  const tier1 = resolveDailyModel({
    requested: tier1Model || resolvedDefault,
    installed,
    primary: DAILY_PRIMARY_MODEL,
    fallback: DAILY_FALLBACK_MODEL
  });
  const tier2 = resolveDailyModel({
    requested: tier2Model || DAILY_PRIMARY_MODEL,
    installed,
    primary: DAILY_PRIMARY_MODEL,
    fallback: tier1
  });
  const routed = createRoutedOllamaProvider({
    endpoint,
    fetchImpl,
    timeoutMs,
    stream,
    keepAlive,
    models: { 1: [tier1, DAILY_FALLBACK_MODEL], 2: [tier2, DAILY_FALLBACK_MODEL] }
  });
  return {
    ...routed,
    model: resolvedDefault,
    defaultModel: resolvedDefault,
    tier1Model: tier1,
    tier2Model: tier2,
    fallbackModel: DAILY_FALLBACK_MODEL,
    onDemandModel: ON_DEMAND_MODEL,
    isExplicitOnDemandRequest,
    ensureExclusiveResident
  };
}

export async function createDailyOllamaProvider({
  requestedModel = DAILY_PRIMARY_MODEL,
  endpoint = DEFAULT_OLLAMA_ENDPOINT,
  fetchImpl = fetch,
  timeoutMs = 120000,
  stream = false,
  keepAlive = DEFAULT_KEEP_ALIVE,
  router = true
} = {}) {
  if (router) {
    return createRoutedOllamaProviderWithFallback({
      endpoint,
      fetchImpl,
      timeoutMs,
      defaultModel: requestedModel,
      stream,
      keepAlive
    });
  }
  let installed = null;
  try {
    installed = await listInstalledOllamaModels(endpoint, fetchImpl);
  } catch {
    installed = null;
  }
  const model = resolveDailyModel({ requested: requestedModel, installed });
  return createOllamaProvider({ model, endpoint, fetchImpl, timeoutMs, stream, keepAlive });
}

export async function probeOllamaProvider(provider, fetchImpl = provider.fetchImpl ?? fetch) {
  assertLoopback(provider.endpoint);
  const response = await fetchImpl(`${provider.endpoint}/api/tags`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Ollama /api/tags: HTTP ${response.status}`);
  const tags = await response.json();
  const wanted = provider.model ?? provider.defaultModel;
  const installed = tags.models?.find(item => item.name === wanted);
  if (!installed) {
    const fallbackName = provider.fallbackModel ?? null;
    const fallback = fallbackName ? tags.models?.find(item => item.name === fallbackName) : null;
    if (!fallback) throw new Error(`Modelo local ausente: ${wanted}`);
    return { digest: fallback.digest ?? null, model: fallback.name, endpoint: provider.endpoint, fallback: true };
  }
  return { digest: installed.digest ?? null, model: installed.name, endpoint: provider.endpoint };
}