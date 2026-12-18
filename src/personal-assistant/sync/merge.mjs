import { SYNC_CONTEXTS } from "./constants.mjs";

/**
 * @typedef {Object} SyncVector
 * @property {Record<string, number>} clocks
 */

/**
 * @typedef {Object} SyncRecord
 * @property {string} id
 * @property {'personal' | 'professional'} context
 * @property {string} kind
 * @property {Record<string, unknown>} payload
 * @property {SyncVector} vector
 * @property {string} updatedAt
 * @property {boolean} [tombstone]
 * @property {string} [lastWriterNodeId]
 */

function vectorSum(vector) {
  return Object.values(vector?.clocks ?? {}).reduce((a, b) => a + b, 0);
}

function bumpVector(vector, nodeId) {
  const clocks = { ...(vector?.clocks ?? {}) };
  clocks[nodeId] = (clocks[nodeId] ?? 0) + 1;
  return { clocks };
}

/**
 * Orden determinista: mayor suma de reloj → lex lastWriter → ISO updatedAt.
 */
export function compareRecords(a, b) {
  const sumA = vectorSum(a.vector);
  const sumB = vectorSum(b.vector);
  if (sumA !== sumB) return sumA > sumB ? 1 : -1;
  const wA = a.lastWriterNodeId ?? "";
  const wB = b.lastWriterNodeId ?? "";
  if (wA !== wB) return wA > wB ? 1 : -1;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? 1 : -1;
  return 0;
}

export function mergeRecordPair(local, remote) {
  if (!local) return structuredClone(remote);
  if (!remote) return structuredClone(local);
  const winner = compareRecords(local, remote) >= 0 ? local : remote;
  if (local.tombstone && remote.tombstone) {
    return { ...winner, tombstone: true, payload: {} };
  }
  if (winner.tombstone) {
    return { ...winner, tombstone: true, payload: {} };
  }
  return structuredClone(winner);
}

/**
 * @param {Map<string, SyncRecord>} target
 * @param {SyncRecord[]} incoming
 */
export function applyMergedRecords(target, incoming) {
  for (const rec of incoming) {
    if (!SYNC_CONTEXTS.includes(rec.context)) {
      throw new Error(`Contexto sync no permitido: ${rec.context}`);
    }
    const current = target.get(rec.id);
    target.set(rec.id, mergeRecordPair(current, rec));
  }
}

export function createRecord({
  id,
  context,
  kind,
  payload,
  nodeId,
  vector = { clocks: {} },
  updatedAt = new Date().toISOString(),
  tombstone = false
}) {
  return {
    id,
    context,
    kind,
    payload: tombstone ? {} : payload,
    vector: bumpVector(vector, nodeId),
    updatedAt,
    tombstone,
    lastWriterNodeId: nodeId
  };
}

export function recordsForContext(recordsMap, context) {
  return [...recordsMap.values()].filter((r) => r.context === context && !r.tombstone);
}