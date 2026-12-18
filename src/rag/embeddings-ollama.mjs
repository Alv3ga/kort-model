/**
 * Embeddings semánticos opcionales vía Ollama loopback estricto 127.0.0.1:11434.
 * Degradación transparente si no hay servidor/modelo.
 */

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 11434;
const DEFAULT_MODEL = "nomic-embed-text";

export function createOllamaEmbeddingClient(options = {}) {
  const host = options.host ?? DEFAULT_HOST;
  const port = options.port ?? DEFAULT_PORT;
  if (host !== "127.0.0.1" && host !== "::1") {
    throw new Error("Embeddings Ollama solo en loopback 127.0.0.1 (fail-closed)");
  }
  const baseUrl = `http://${host}:${port}`;
  const model = options.model ?? DEFAULT_MODEL;
  const fetchImpl = options.fetch ?? globalThis.fetch;

  return {
    host,
    port,
    model,
    async embed(text) {
      if (!fetchImpl) return null;
      try {
        const res = await fetchImpl(`${baseUrl}/api/embeddings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model, prompt: String(text).slice(0, 8000) })
        });
        if (!res.ok) return null;
        const json = await res.json();
        const vec = json.embedding;
        if (!Array.isArray(vec) || vec.length === 0) return null;
        return vec.map(Number);
      } catch {
        return null;
      }
    },
    async health() {
      if (!fetchImpl) return { ok: false, reason: "no-fetch" };
      try {
        const res = await fetchImpl(`${baseUrl}/api/tags`, { method: "GET" });
        return { ok: res.ok, status: res.status };
      } catch (error) {
        return { ok: false, reason: error?.message ?? "offline" };
      }
    }
  };
}

export function cosineSimilarity(a, b) {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Reciprocal Rank Fusion (RRF) */
export function reciprocalRankFusion(lists, { k = 60 } = {}) {
  const scores = new Map();
  for (const list of lists) {
    list.forEach((item, rank) => {
      const key = item.chunkId ?? item.id;
      const prev = scores.get(key) ?? { item, score: 0 };
      prev.score += 1 / (k + rank + 1);
      prev.item = item;
      scores.set(key, prev);
    });
  }
  return [...scores.values()].sort((a, b) => b.score - a.score).map(v => ({ ...v.item, fusionScore: v.score }));
}