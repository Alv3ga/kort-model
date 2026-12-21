import { indexPathKey, pathIsUnderPrefix } from "./path-security.mjs";

/**
 * Índice BM25 en memoria (0-model) cuando FTS5 / node:sqlite no está disponible.
 */

function tokenize(text) {
  return String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9áéíóúüñ]+/i)
    .filter(t => t.length > 1);
}

export function createMemoryBm25Index() {
  /** @type {Map<string, { id: string, namespace: string, file: string, lang: string, page: number, section: string, tokens: string[], text: string }>} */
  const docs = new Map();
  /** @type {Map<string, number>} */
  const df = new Map();
  let totalLen = 0;

  function addDoc(record) {
    const tokens = tokenize(record.text);
    docs.set(record.id, { ...record, tokens });
    const seen = new Set(tokens);
    for (const t of seen) df.set(t, (df.get(t) ?? 0) + 1);
    totalLen += tokens.length;
  }

  function searchBm25(query, { namespace, limit = 10, k1 = 1.2, b = 0.75 } = {}) {
    const qTokens = tokenize(query);
    const N = docs.size || 1;
    const avgdl = totalLen / N;
    const results = [];
    for (const doc of docs.values()) {
      if (namespace && doc.namespace !== namespace) continue;
      const dl = doc.tokens.length || 1;
      let score = 0;
      const tf = new Map();
      for (const t of doc.tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const qt of qTokens) {
        const n = df.get(qt) ?? 0;
        if (n === 0) continue;
        const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
        const f = tf.get(qt) ?? 0;
        score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (dl / avgdl))));
      }
      if (score > 0) results.push({ id: doc.id, score, doc });
    }
    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  function rebuildStats() {
    df.clear();
    totalLen = 0;
    for (const doc of docs.values()) {
      totalLen += doc.tokens.length;
      for (const t of new Set(doc.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
    }
  }

  function removeWhere(predicate) {
    let removed = 0;
    for (const [id, doc] of [...docs.entries()]) {
      if (!predicate(doc)) continue;
      docs.delete(id);
      removed += 1;
    }
    if (removed) rebuildStats();
    return removed;
  }

  return {
    addDoc,
    searchBm25,
    size: () => docs.size,
    listDocs: () => [...docs.values()],
    deleteByFilePath(filePath) {
      return this.removeByFile(filePath);
    },
    removeByFile(filePath) {
      const key = indexPathKey(filePath);
      return removeWhere((doc) => indexPathKey(doc.file) === key);
    },
    removeByPrefix(prefix) {
      return removeWhere((doc) => pathIsUnderPrefix(doc.file, prefix));
    },
    clear: () => { docs.clear(); df.clear(); totalLen = 0; }
  };
}