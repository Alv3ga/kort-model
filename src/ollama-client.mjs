const ENDPOINT = "http://127.0.0.1:11434";

/** Normaliza salida del modelo eliminando bloques de pensamiento interno. */
export function stripThinkingBlocks(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/<think>[\s\S]*?<\/redacted_thinking>/gi, "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<redacted_reasoning>[\s\S]*?<\/redacted_reasoning>/gi, "")
    .trim();
}

export function assertLoopback(endpoint = ENDPOINT) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("Dirección de Ollama no válida");
  }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.port !== "11434") {
    throw new Error("Ollama solo se usa en http://127.0.0.1:11434");
  }
  return endpoint;
}

export const OLLAMA_TAGS_TIMEOUT_MS = 2500;

/**
 * Lista modelos instalados en Ollama loopback. Cualquier fallo (red, timeout,
 * HTTP, JSON inválido) se propaga al llamador para que falle cerrado.
 */
export async function listOllamaTags({
  endpoint = ENDPOINT,
  fetchImpl = fetch,
  timeoutMs = OLLAMA_TAGS_TIMEOUT_MS
} = {}) {
  assertLoopback(endpoint);
  const response = await fetchImpl(endpoint + "/api/tags", {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error("Ollama HTTP " + response.status);
  const tags = await response.json();
  if (!tags || typeof tags !== "object" || !Array.isArray(tags.models)) {
    throw new Error("Ollama /api/tags no devolvió una lista de modelos");
  }
  return tags.models;
}

export async function ollamaChat({
  model,
  messages,
  endpoint = ENDPOINT,
  fetchImpl = fetch,
  timeoutMs = 120000,
  stream = false,
  onToken = null
}) {
  assertLoopback(endpoint);
  const response = await fetchImpl(endpoint + "/api/chat", {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: Boolean(stream),
      think: false,
      messages,
      options: { temperature: 0.2, num_ctx: 4096, num_predict: 500 }
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error("Ollama HTTP " + response.status);
  if (!stream) {
    const result = await response.json();
    const raw = result.message?.content ?? "";
  const clean = stripThinkingBlocks(raw);
    if (!clean) throw new Error("Ollama no devolvió texto");
    return clean;
  }
  if (!response.body?.getReader) {
    throw new Error("Streaming no soportado en esta respuesta");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let assembled = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let chunk;
      try {
        chunk = JSON.parse(line);
      } catch {
        continue;
      }
      const piece = chunk.message?.content ?? "";
      if (piece) {
        assembled += piece;
        if (onToken) onToken(piece);
      }
      if (chunk.done) break;
    }
  }
  const clean = stripThinkingBlocks(assembled);
  if (!clean) throw new Error("Ollama no devolvió texto");
  return clean;
}
