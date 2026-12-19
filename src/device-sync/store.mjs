import { SYNC_COLLECTIONS } from "./constants.mjs";
import { sanitizeOutboundRecord } from "./filter.mjs";
import { createLocalRecord, mergeRecordPair } from "./merge.mjs";

function recordKey(collection, id) {
  return `${collection}:${id}`;
}

export function createContinuityStore({ deviceId, now }) {
  /** @type {Map<string, object>} */
  const records = new Map();
  /** @type {object[]} */
  const eventLog = [];
  /** @type {Map<string, number>} */
  const lastAppliedWriterSeq = new Map();
  /** @type {Set<string>} */
  const appliedEventIds = new Set();
  let localSeq = 0;

  function clockNow() {
    return typeof now === "function" ? now() : new Date().toISOString();
  }

  function put(collection, input) {
    if (!SYNC_COLLECTIONS.includes(collection)) {
      throw new Error(`Colección de continuidad no permitida: ${collection}`);
    }
    if (!input?.id) throw new Error("Registro sin identificador");
    const key = recordKey(collection, input.id);
    const previous = records.get(key) ?? null;
    const record = createLocalRecord({
      collection,
      id: input.id,
      payload: input.payload ?? {},
      deviceId,
      previous,
      updatedAt: input.updatedAt ?? clockNow(),
      tombstone: input.tombstone === true,
      scope: {
        syncable: input.syncable,
        authorized: input.authorized,
        secret: input.secret,
        private: input.private,
        classification: input.classification
      }
    });
    records.set(key, record);
    localSeq += 1;
    const event = {
      eventId: `${deviceId}:${localSeq}`,
      writerId: deviceId,
      writerSeq: localSeq,
      collection,
      recordId: input.id,
      op: record.tombstone ? "tombstone" : "upsert",
      record: structuredClone(record),
      at: record.updatedAt
    };
    eventLog.push(event);
    appliedEventIds.add(event.eventId);
    lastAppliedWriterSeq.set(deviceId, localSeq);
    return { record, event };
  }

  function applyRemoteEvent(event) {
    if (!event?.eventId || !event.writerId || typeof event.writerSeq !== "number") {
      throw new Error("Evento remoto no válido");
    }
    if (appliedEventIds.has(event.eventId)) {
      return { applied: false, reason: "duplicate" };
    }
    const last = lastAppliedWriterSeq.get(event.writerId) ?? 0;
    if (event.writerSeq <= last) {
      appliedEventIds.add(event.eventId);
      return { applied: false, reason: "stale-seq" };
    }
    const outbound = sanitizeOutboundRecord(event.collection, event.record);
    if (!outbound) {
      appliedEventIds.add(event.eventId);
      lastAppliedWriterSeq.set(event.writerId, event.writerSeq);
      return { applied: false, reason: "filtered" };
    }
    const key = recordKey(event.collection, event.recordId);
    const current = records.get(key) ?? null;
    records.set(key, mergeRecordPair(current, outbound));
    appliedEventIds.add(event.eventId);
    lastAppliedWriterSeq.set(event.writerId, event.writerSeq);
    eventLog.push(structuredClone(event));
    return { applied: true, reason: "merged" };
  }

  function list(collection) {
    return [...records.values()].filter((r) => r.collection === collection && !r.tombstone);
  }

  function get(collection, id) {
    const rec = records.get(recordKey(collection, id));
    if (!rec || rec.tombstone) return null;
    return structuredClone(rec);
  }

  function exportEventsSince(peerWriterSeq = {}) {
    return eventLog
      .filter((event) => {
        const seen = peerWriterSeq[event.writerId] ?? 0;
        return event.writerSeq > seen;
      })
      .map((event) => {
        const safe = sanitizeOutboundRecord(event.collection, event.record);
        if (!safe) return null;
        return { ...structuredClone(event), record: safe };
      })
      .filter(Boolean);
  }

  function snapshotCursors() {
    return Object.fromEntries(lastAppliedWriterSeq);
  }

  return {
    put,
    get,
    list,
    applyRemoteEvent,
    exportEventsSince,
    snapshotCursors,
    appliedEventIds: () => new Set(appliedEventIds),
    eventCount: () => eventLog.length,
    localSeq: () => localSeq,
    allRecords: () => [...records.values()].map((r) => structuredClone(r))
  };
}
