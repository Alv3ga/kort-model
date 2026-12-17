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
    }
  };
}