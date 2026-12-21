const ENDPOINT = "http://127.0.0.1:11434";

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

export async function ollamaChat({
  model,
  messages,
  endpoint = ENDPOINT,
  fetchImpl = fetch,
  timeoutMs = 120000
}) {
  assertLoopback(endpoint);
  const response = await fetchImpl(endpoint + "/api/chat", {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      messages,
      options: { temperature: 0.2, num_ctx: 4096, num_predict: 500 }
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error("Ollama HTTP " + response.status);
  const result = await response.json();
  if (typeof result.message?.content !== "string" || !result.message.content.trim()) {
    throw new Error("Ollama no devolvió texto");
  }
  return result.message.content.trim();
}
