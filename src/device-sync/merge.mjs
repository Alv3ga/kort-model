/**
 * Reloj vectorial + LWW determinista + lápidas.
 * Concurrentes: gana updatedAt más reciente; empate → writerId lexicográfico mayor.
 */

export function emptyClock() {
  return { clocks: {} };
}

export function bumpClock(vector, deviceId) {
  const clocks = { ...(vector?.clocks ?? {}) };
  clocks[deviceId] = (clocks[deviceId] ?? 0) + 1;
  return { clocks };
}

export function mergeClocks(a, b) {
  const clocks = { ...(a?.clocks ?? {}) };
  for (const [id, tick] of Object.entries(b?.clocks ?? {})) {
    clocks[id] = Math.max(clocks[id] ?? 0, tick);
  }
  return { clocks };
}

function clockEntries(vector) {
  return Object.entries(vector?.clocks ?? {});
}

/** @returns {'equal'|'before'|'after'|'concurrent'} */
export function compareClocks(a, b) {
  const ids = new Set([...clockEntries(a).map(([id]) => id), ...clockEntries(b).map(([id]) => id)]);
  let aBefore = false;
  let bBefore = false;
  for (const id of ids) {
    const av = a?.clocks?.[id] ?? 0;
    const bv = b?.clocks?.[id] ?? 0;
    if (av < bv) aBefore = true;
    if (bv < av) bBefore = true;
  }
  if (!aBefore && !bBefore) return "equal";
  if (aBefore && !bBefore) return "before";
  if (bBefore && !aBefore) return "after";
  return "concurrent";
}

export function compareRecordsLww(a, b) {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? 1 : -1;
  const wA = a.writerId ?? "";
  const wB = b.writerId ?? "";
  if (wA !== wB) return wA > wB ? 1 : -1;
  const idA = a.eventId ?? "";
  const idB = b.eventId ?? "";
  if (idA !== idB) return idA > idB ? 1 : -1;
  return 0;
}

export function mergeRecordPair(local, remote) {
  if (!local) return remote ? structuredClone(remote) : null;
  if (!remote) return structuredClone(local);
  const order = compareClocks(local.vector, remote.vector);
  let winner;
  if (order === "after") winner = local;
  else if (order === "before") winner = remote;
  else winner = compareRecordsLww(local, remote) >= 0 ? local : remote;
  const merged = structuredClone(winner);
  merged.vector = mergeClocks(local.vector, remote.vector);
  if (winner.tombstone) {
    merged.tombstone = true;
    merged.payload = {};
  }
  return merged;
}

export function createLocalRecord({
  collection,
  id,
  payload,
  deviceId,
  previous = null,
  updatedAt,
  tombstone = false,
  scope = {}
}) {
  const vector = bumpClock(previous?.vector ?? emptyClock(), deviceId);
  return {
    collection,
    id,
    payload: tombstone ? {} : payload,
    vector,
    updatedAt,
    writerId: deviceId,
    tombstone,
    syncable: scope.syncable,
    authorized: scope.authorized,
    secret: scope.secret === true,
    private: scope.private === true,
    classification: scope.classification ?? "sync"
  };
}
