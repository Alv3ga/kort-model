/**
 * Evita avisos duplicados e interrupciones innecesarias.
 */
export function createDedupRegistry({ cooldownMs = 15 * 60 * 1000 } = {}) {
  /** @type {Map<string, number>} */
  const lastSeen = new Map();

  return {
    keyFor(alert) {
      return `${alert.kind}:${alert.sourceId ?? alert.summary}`;
    },
    shouldEmit(alert, now = Date.now()) {
      const key = this.keyFor(alert);
      const prev = lastSeen.get(key);
      if (prev !== undefined && now - prev < cooldownMs) return false;
      lastSeen.set(key, now);
      return true;
    },
    reset() {
      lastSeen.clear();
    },
    exportState() {
      return { cooldownMs, lastSeen: [...lastSeen.entries()] };
    },
    loadState(snapshot) {
      lastSeen.clear();
      for (const entry of snapshot?.lastSeen ?? []) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const [key, at] = entry;
        if (typeof key === "string" && Number.isFinite(at)) lastSeen.set(key, at);
      }
    }
  };
}