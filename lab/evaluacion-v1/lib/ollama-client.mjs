import { performance } from "node:perf_hooks";

export const DEFAULT_ENDPOINT = "http://127.0.0.1:11434";
export const DEFAULT_TIMEOUT_MS = 120000;
const METADATA_TIMEOUT_MS = 10000;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export class OllamaError extends Error {
  constructor(kind, message, details = {}) {
    super(message);
    this.name = "OllamaError";
    this.kind = kind;
    this.details = details;
  }
}

// The request completed but the model produced nothing reviewable: these are
// outcomes of the model under test (scored 0), not infrastructure failures.
export const MODEL_FAILURE_KINDS = Object.freeze([
  "empty_response",
  "thinking_exhausted_budget",
  "model_repetition_abort"
]);

export function assertLoopbackEndpoint(endpoint = DEFAULT_ENDPOINT) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error(`Dirección de Ollama no válida: ${endpoint}`);
  }
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname) || url.username || url.password) {
    throw new Error("Kort Lab solo usa Ollama en loopback (http://127.0.0.1:PUERTO)");
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error("El endpoint de Ollama no debe incluir ruta ni parámetros");
  }
  return url.origin;
}

export function classifyError(error) {
  if (error instanceof OllamaError) return error;
  const message = String(error?.message ?? error);
  if (error?.name === "TimeoutError") return new OllamaError("timeout", "Tiempo de espera agotado");
  if (error?.name === "AbortError") return new OllamaError("aborted", "Petición abortada");
  const code = error?.cause?.code ?? error?.code ?? null;
  if (code || (error instanceof TypeError && /fetch failed/i.test(message))) {
    return new OllamaError("connection", `Sin conexión con Ollama${code ? ` (${code})` : ""}`, { code });
  }
  return new OllamaError("unknown", message);
}

// Thinking models may return reasoning inline (`<think>…</think>`) or in
// `message.thinking`; only the visible answer is reviewed, the rest is kept raw.
export function splitThinking(content) {
  const blocks = [];
  let answer = content.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner) => {
    blocks.push(inner.trim());
    return "";
  });
  const unclosed = answer.search(/<think>/i);
  if (unclosed >= 0) {
    blocks.push(answer.slice(unclosed + "<think>".length).trim());
    answer = answer.slice(0, unclosed);
  }
  return { answer: answer.trim(), thinking: blocks.filter(Boolean).join("\n\n") };
}

function nsToMs(value) {
  return Number.isFinite(value) ? Math.round(value / 1e6) : null;
}

export function chatMetrics(data, wallMs) {
  const evalCount = Number.isFinite(data?.eval_count) ? data.eval_count : null;
  const evalNs = Number.isFinite(data?.eval_duration) ? data.eval_duration : null;
  return {
    wallMs,
    totalDurationMs: nsToMs(data?.total_duration),
    loadDurationMs: nsToMs(data?.load_duration),
    promptEvalCount: Number.isFinite(data?.prompt_eval_count) ? data.prompt_eval_count : null,
    promptEvalMs: nsToMs(data?.prompt_eval_duration),
    evalCount,
    evalMs: nsToMs(evalNs),
    tokensPerSecond: evalCount && evalNs ? Number((evalCount / (evalNs / 1e9)).toFixed(2)) : null
  };
}

export function thinkingText(message, inlineThinking = "") {
  return [message?.thinking, inlineThinking]
    .filter(part => typeof part === "string" && part.trim())
    .join("\n\n");
}

export function diagnoseEmptyAnswer({ thinking, doneReason }) {
  const thinkingChars = typeof thinking === "string" ? thinking.length : 0;
  if (thinkingChars > 0 && doneReason === "length") {
    return {
      kind: "thinking_exhausted_budget",
      diagnosis: "thinking_exhausted_budget",
      message:
        "El razonamiento agotó num_predict (done_reason=length) y message.content quedó vacío; envía think:false para evaluar la respuesta final",
      thinkingChars,
      doneReason
    };
  }
  return {
    kind: "empty_response",
    diagnosis: thinkingChars > 0 ? "thinking_without_answer" : "empty_content",
    message: "Ollama devolvió una respuesta vacía",
    thinkingChars,
    doneReason: doneReason ?? null
  };
}

export function parseChatResponse(data, wallMs) {
  const rawContent = data?.message?.content;
  const doneReason = typeof data?.done_reason === "string" ? data.done_reason : null;
  const metrics = chatMetrics(data, wallMs);
  if (typeof rawContent !== "string") {
    const thinking = thinkingText(data?.message);
    if (thinking) {
      const diagnosis = diagnoseEmptyAnswer({ thinking, doneReason });
      throw new OllamaError(diagnosis.kind, diagnosis.message, {
        rawContent: rawContent ?? null,
        thinking,
        thinkingChars: diagnosis.thinkingChars,
        doneReason,
        diagnosis: diagnosis.diagnosis,
        metrics
      });
    }
    throw new OllamaError("invalid_json", "La respuesta de Ollama no contiene message.content");
  }
  const inline = splitThinking(rawContent);
  const thinking = thinkingText(data.message, inline.thinking);
  if (!inline.answer) {
    const diagnosis = diagnoseEmptyAnswer({ thinking, doneReason });
    throw new OllamaError(diagnosis.kind, diagnosis.message, {
      rawContent,
      thinking: thinking || null,
      thinkingChars: diagnosis.thinkingChars,
      doneReason,
      diagnosis: diagnosis.diagnosis,
      metrics
    });
  }
  return {
    answer: inline.answer,
    rawContent,
    thinking: thinking || null,
    thinkingChars: thinking.length,
    doneReason,
    modelReported: typeof data.model === "string" ? data.model : null,
    metrics
  };
}

export function createOllamaClient({
  endpoint = DEFAULT_ENDPOINT,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch
} = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new Error("timeoutMs debe ser un entero positivo");
  const base = assertLoopbackEndpoint(endpoint);

  async function request(pathname, { method = "GET", body, timeout = timeoutMs } = {}) {
    const signal = AbortSignal.timeout(timeout);
    let response;
    let text;
    try {
      response = await fetchImpl(base + pathname, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal
      });
      text = await response.text();
    } catch (error) {
      throw classifyError(error);
    }
    if (!response.ok) {
      let detail = text.slice(0, 300);
      try {
        detail = JSON.parse(text).error ?? detail;
      } catch {
        // body is not JSON; keep the raw snippet
      }
      const kind = /repeat limit|prediction aborted/i.test(detail) ? "model_repetition_abort" : "http";
      throw new OllamaError(kind, `Ollama HTTP ${response.status}: ${detail}`, { status: response.status });
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new OllamaError("invalid_json", `Ollama devolvió JSON no válido (${text.length} bytes)`, {
        snippet: text.slice(0, 200)
      });
    }
  }

  return {
    endpoint: base,
    timeoutMs,
    version: () => request("/api/version", { timeout: METADATA_TIMEOUT_MS }),
    tags: () => request("/api/tags", { timeout: METADATA_TIMEOUT_MS }),
    ps: () => request("/api/ps", { timeout: METADATA_TIMEOUT_MS }),
    async load(model) {
      const start = performance.now();
      await request("/api/generate", { method: "POST", body: { model, prompt: "", stream: false } });
      return Math.round(performance.now() - start);
    },
    async chat({ model, messages, options, think = false }) {
      const body = { model, messages, stream: false, options };
      // `null` omits the field so Ollama uses the model default (thinking on
      // for qwen3 / qwen3.5). Evaluation of final answers sends false.
      if (think !== null) body.think = think;
      const start = performance.now();
      try {
        const data = await request("/api/chat", { method: "POST", body });
        return parseChatResponse(data, Math.round(performance.now() - start));
      } catch (error) {
        const classified = classifyError(error);
        classified.details.wallMs ??= Math.round(performance.now() - start);
        throw classified;
      }
    }
  };
}

export function findInstalledModel(tags, model) {
  const models = Array.isArray(tags?.models) ? tags.models : [];
  const wanted = model.includes(":") ? [model] : [model, `${model}:latest`];
  return models.find(entry => wanted.includes(entry?.name) || wanted.includes(entry?.model)) ?? null;
}
