import { randomBytes } from "node:crypto";
import { encryptSensitiveJson, decryptSensitiveJson } from "../security/sensitive-memory.mjs";
import { applyMergedRecords, createRecord } from "./merge.mjs";
import { SYNC_AT_REST_LABEL } from "./constants.mjs";

/**
 * Almacén local cifrado en reposo (AES-256-GCM vía sensitive-memory).
 * @param {Object} options
 * @param {string} options.nodeId
 * @param {Buffer} options.atRestKey 32 bytes
 * @param {Map<string, import('./merge.mjs').SyncRecord>} [options.initial]
 */
export function createSyncStore({ nodeId, atRestKey, initial = null }) {
  /** @type {Map<string, import('./merge.mjs').SyncRecord>} */
  const records = initial ? new Map(initial) : new Map();
  let dirty = false;
  /** @type {Record<string, number>} */
  const peerCursor = {};

  function upsert({ id, context, kind, payload, tombstone = false }) {
    const existing = records.get(id);
    const next = createRecord({
      id,
      context,
      kind,
      payload,
      nodeId,
      vector: existing?.vector ?? { clocks: {} },
      tombstone
    });
    records.set(id, next);
    dirty = true;
    return next;
  }

  function exportDirtySince(cursorByPeer = peerCursor) {
    const out = [];
    for (const rec of records.values()) {
      const peerMax = Math.max(...Object.values(cursorByPeer), 0);
      const recSum = Object.values(rec.vector.clocks).reduce((a, b) => a + b, 0);
      if (recSum > peerMax || dirty) {
        out.push(structuredClone(rec));
      }
    }
    return out;
  }

  function applyRemote(incoming) {
    applyMergedRecords(records, incoming);
    dirty = true;
    for (const rec of incoming) {
      for (const [nid, tick] of Object.entries(rec.vector.clocks)) {
        peerCursor[nid] = Math.max(peerCursor[nid] ?? 0, tick);
      }
    }
  }

  function sealAtRest() {
    const plain = {
      records: [...records.entries()],
      peerCursor,
      sealedAt: new Date().toISOString()
    };
    return encryptSensitiveJson(plain, atRestKey);
  }

  function openAtRest(blob) {
    const plain = decryptSensitiveJson(blob, atRestKey);
    records.clear();
    for (const [id, rec] of plain.records ?? []) {
      records.set(id, rec);
    }
    Object.assign(peerCursor, plain.peerCursor ?? {});
    dirty = false;
  }

  return {
    nodeId,
    upsert,
    get(id) {
      return records.get(id);
    },
    all() {
      return [...records.values()];
    },
    byContext(context) {
      return [...records.values()].filter((r) => r.context === context);
    },
    applyRemote,
    exportDirtySince,
    markClean() {
      dirty = false;
    },
    isDirty() {
      return dirty;
    },
    peerCursor: () => ({ ...peerCursor }),
    sealAtRest,
    openAtRest
  };
}

export function generateAtRestKey() {
  return randomBytes(32);
}

export function atRestAad() {
  return SYNC_AT_REST_LABEL;
}