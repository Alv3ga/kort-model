const ENDPOINT = "http://127.0.0.1:11434";

/** keep_alive controlado: ni inmediato (0) ni infinito (-1). */
export const DEFAULT_KEEP_ALIVE = "5m";

export function assertKeepAlive(value = DEFAULT_KEEP_ALIVE) {
  const raw = value === undefined || value === null || value === "" ? DEFAULT_KEEP_ALIVE : value;
  if (raw === -1 || raw === "-1" || String(raw).toLowerCase() === "forever") {
    throw new Error("keep_alive infinito rechazado (fail-closed)");
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) throw new Error("keep_alive no válido");
    return raw;
  }
  const text = String(raw).trim();
  if (text === "0") return 0;
  if (!/^\d+[smh]$/i.test(text) && !/^\d+$/.test(text)) {
    throw new Error("keep_alive debe ser 0, segundos o duración Ns/Nm/Nh");
  }
  return text;
}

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

function combineAbortSignals(timeoutMs, signal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([timeout, signal]);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (timeout.aborted || signal.aborted) {
    controller.abort();
    return controller.signal;
  }
  timeout.addEventListener("abort", abort, { once: true });
  signal.addEventListener("abort", abort, { once: true });
  return controller.signal;
}

export async function ollamaChat({
  model,
  messages,
  endpoint = ENDPOINT,
  fetchImpl = fetch,
  timeoutMs = 120000,
  stream = false,
  onToken = null,
  keepAlive = DEFAULT_KEEP_ALIVE,
  signal = null
}) {
  assertLoopback(endpoint);
  const keep_alive = assertKeepAlive(keepAlive);
  const response = await fetchImpl(endpoint + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: Boolean(stream),
      think: false,
      keep_alive,
      messages,
      options: { temperature: 0.2, num_ctx: 4096, num_predict: 500 }
    }),
    signal: combineAbortSignals(timeoutMs, signal)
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
