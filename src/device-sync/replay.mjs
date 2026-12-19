/**
 * Anti-replay: secuencia estrictamente creciente y nonce único por (sesión, emisor).
 * El estado solo avanza después de autenticar el sobre (AES-GCM).
 */
export function createReplayGuard({ maxNonces = 4096 } = {}) {
  /** @type {Map<string, number>} */
  const lastSeq = new Map();
  /** @type {Set<string>} */
  const seenNonces = new Set();
  /** @type {string[]} */
  const nonceQueue = [];

  function prune() {
    while (nonceQueue.length > maxNonces) {
      const old = nonceQueue.shift();
      if (old) seenNonces.delete(old);
    }
  }

  function key(sessionId, peerId) {
    return `${sessionId}:${peerId}`;
  }

  return {
    assertFresh({ sessionId, peerId, seq, nonce }) {
      if (typeof sessionId !== "string" || !sessionId) {
        throw new Error("Sesión anti-replay no válida");
      }
      if (typeof peerId !== "string" || !peerId) {
        throw new Error("Emisor anti-replay no válido");
      }
      if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1) {
        throw new Error("Secuencia anti-replay no válida");
      }
      if (typeof nonce !== "string" || nonce.length < 16) {
        throw new Error("Nonce no válido");
      }
      const seqKey = key(sessionId, peerId);
      const prev = lastSeq.get(seqKey) ?? 0;
      if (seq <= prev) {
        throw new Error("Secuencia anti-replay rechazada");
      }
      const nonceKey = `${seqKey}:${nonce}`;
      if (seenNonces.has(nonceKey)) {
        throw new Error("Replay detectado");
      }
      lastSeq.set(seqKey, seq);
      seenNonces.add(nonceKey);
      nonceQueue.push(nonceKey);
      prune();
    },
    snapshot() {
      return {
        lastSeq: Object.fromEntries(lastSeq),
        nonceCount: seenNonces.size
      };
    },
    resetSession(sessionId) {
      for (const seqKey of [...lastSeq.keys()]) {
        if (seqKey.startsWith(`${sessionId}:`)) lastSeq.delete(seqKey);
      }
      for (const nonceKey of [...seenNonces]) {
        if (nonceKey.startsWith(`${sessionId}:`)) seenNonces.delete(nonceKey);
      }
    }
  };
}
