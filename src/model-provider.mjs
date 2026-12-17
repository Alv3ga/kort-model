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
  timeoutMs = 120000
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
    async complete(messages) {
      return ollamaChat({ model, messages, endpoint, fetchImpl, timeoutMs });
    }
  };
}

/** Adaptador compatible con `reply({ chat })` sin acoplar el núcleo a Ollama. */
export function providerChat(provider) {
  if (!provider) return null;
  return (messages) => provider.complete(messages);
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