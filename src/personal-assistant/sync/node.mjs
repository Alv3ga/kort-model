import { randomUUID } from "node:crypto";
import { deriveSessionKey } from "./crypto.mjs";
import { createPairingOffer } from "./pairing.mjs";
import { createSyncStore, generateAtRestKey } from "./store.mjs";
import { startSyncServer } from "./server.mjs";
import { createSyncClient } from "./client.mjs";

/**
 * @typedef {Object} SyncNodeInternal
 * @property {string} nodeId
 * @property {'acer'|'pixel'} role
 * @property {string} state
 * @property {string|null} sessionId
 * @property {Buffer|null} sessionKey
 * @property {ReturnType<createSyncStore>} store
 */

/**
 * Nodo de sincronización privada (Acer o Pixel).
 */
export function createSyncNode(options = {}) {
  const role = options.role ?? "acer";
  const nodeId = options.nodeId ?? `${role}-${randomUUID().slice(0, 8)}`;
  const atRestKey = options.atRestKey ?? generateAtRestKey();
  const store = createSyncStore({ nodeId, atRestKey, initial: options.initialRecords });
  let state = "disconnected";
  let sessionId = null;
  /** @type {Buffer|null} */
  let sessionKey = null;
  /** @type {ReturnType<createPairingOffer>|null} */
  let pairingOffer = null;
  /** @type {import('node:http').Server|null} */
  let httpServer = null;

  function setState(next) {
    state = next;
  }

  function beginPairingOffer(ttlMs) {
    pairingOffer = createPairingOffer(nodeId, { ttlMs });
    setState("pairing");
    return { secretHex: pairingOffer.secretHex, expiresAt: pairingOffer.expiresAt };
  }

  function getPairingOffer() {
    return pairingOffer;
  }

  function completePairing({ peerNodeId, peerRole, pairingSecret }) {
    sessionId = randomUUID();
    sessionKey = deriveSessionKey(pairingSecret, sessionId);
    pairingOffer = null;
    setState("syncing");
    return { sessionId, peerNodeId, peerRole };
  }

  async function listen({ host = "127.0.0.1", port = 0, allowLan = false } = {}) {
    const live = internal();
    const server = await startSyncServer({
      host,
      port,
      node: live,
      allowLan
    });
    httpServer = server;
    const addr = server.address();
    return { host, port: typeof addr === "object" && addr ? addr.port : port };
  }

  async function close() {
    if (httpServer) {
      httpServer.closeAllConnections?.();
      await new Promise((resolve, reject) => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      });
      httpServer = null;
    }
    setState("disconnected");
  }

  function connectClient({ baseUrl, pairingSecret, fetchImpl }) {
    return createSyncClient({
      baseUrl,
      nodeId,
      role,
      pairingSecret,
      fetchImpl
    });
  }

  function internal() {
    return {
      get nodeId() {
        return nodeId;
      },
      get role() {
        return role;
      },
      get state() {
        return state;
      },
      get sessionId() {
        return sessionId;
      },
      get sessionKey() {
        return sessionKey;
      },
      store,
      getPairingOffer,
      completePairing,
      setState
    };
  }

  return {
    nodeId,
    role,
    store,
    get state() {
      return state;
    },
    get sessionId() {
      return sessionId;
    },
    get sessionKey() {
      return sessionKey;
    },
    beginPairingOffer,
    completePairing,
    listen,
    close,
    connectClient,
    sealAtRest: () => store.sealAtRest(),
    openAtRest: (blob) => store.openAtRest(blob),
    /** Contrato público alineado con createSyncContractSkeleton */
    contract() {
      return {
        version: 1,
        transport: "local-pairing-only",
        encryption: "aes-256-gcm-chunked",
        publicCloudPayload: "prohibido",
        states: ["disconnected", "pairing", "syncing", "paused"],
        merge: "vector-clock-lww-tombstone",
        nodeId,
        role,
        state,
        paired: Boolean(sessionId)
      };
    }
  };
}

export { createSyncNode as createAcerSyncNode };
export function createPixelSyncNode(options = {}) {
  return createSyncNode({ ...options, role: "pixel" });
}