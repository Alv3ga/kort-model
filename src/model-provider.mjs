import { pickModelForTier, routeToTier } from "./model-router.mjs";
import { assertLoopback, ollamaChat } from "./ollama-client.mjs";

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
  onToken = null
} = {}) {
  if (!model || typeof model !== "string") throw new Error("Falta el nombre del modelo");
  assertLoopback(endpoint);
  return {
    id: `ollama:${model}`,
    kind: "ollama",
    model,
    endpoint,
    fetchImpl,
    timeoutMs,
    stream,
    onToken,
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
        onToken: options.onToken ?? onToken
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
  stream = false
} = {}) {
  assertLoopback(endpoint);
  const tierModels = models ?? undefined;
  return {
    id: "ollama:routed",
    kind: "ollama-routed",
    endpoint,
    fetchImpl,
    timeoutMs,
    stream,
    async complete(messages, options = {}) {
      const userText =
        [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
      const route = routeToTier(userText, { tier: options.tier });
      if (route.tier === 0) {
        throw new Error("Tier 0: sin modelo");
      }
      const model = pickModelForTier(route.tier, { models: tierModels, model: options.model });
      return ollamaChat({
        model,
        messages,
        endpoint,
        fetchImpl,
        timeoutMs,
        stream: options.stream ?? stream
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
  stream = false
} = {}) {
  if (!defaultModel) throw new Error("defaultModel obligatorio");
  const tier1 = tier1Model || defaultModel;
  let tier2 = tier2Model || pickModelForTier(2);
  try {
    const installed = await listInstalledOllamaModels(endpoint, fetchImpl);
    if (!installed.has(tier2)) tier2 = tier1;
  } catch {
    tier2 = tier1;
  }
  const routed = createRoutedOllamaProvider({
    endpoint,
    fetchImpl,
    timeoutMs,
    stream,
    models: { 1: [tier1], 2: [tier2] }
  });
  return { ...routed, defaultModel, tier1Model: tier1, tier2Model: tier2 };
}

export async function probeOllamaProvider(provider, fetchImpl = provider.fetchImpl ?? fetch) {
  assertLoopback(provider.endpoint);
  const response = await fetchImpl(`${provider.endpoint}/api/tags`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Ollama /api/tags: HTTP ${response.status}`);
  const tags = await response.json();
  const installed = tags.models?.find(item => item.name === provider.model);
  if (!installed) throw new Error(`Modelo local ausente: ${provider.model}`);
  return { digest: installed.digest ?? null, model: provider.model, endpoint: provider.endpoint };
}