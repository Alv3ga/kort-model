import { SYNC_PREFIX } from "./constants.mjs";
import { createReplayGuard, deriveSessionKey } from "./crypto.mjs";
import { openMessage, sealMessage, nextSeq } from "./protocol.mjs";
import { pairingSecretToHex } from "./pairing.mjs";

/**
 * @param {Object} options
 * @param {string} options.baseUrl e.g. http://127.0.0.1:PORT
 * @param {string} options.nodeId
 * @param {string} options.role
 * @param {Buffer} options.pairingSecret
 * @param {(url: string, init?: RequestInit) => Promise<Response>} [options.fetchImpl]
 */
export function createSyncClient({
  baseUrl,
  nodeId,
  role,
  pairingSecret,
  fetchImpl = fetch
}) {
  let sessionId = null;
  let sessionKey = null;
  let serverNodeId = null;
  let seq = 0;
  const replay = createReplayGuard();

  async function pair() {
    const res = await fetchImpl(`${baseUrl}${SYNC_PREFIX}/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        pairingSecretHex: pairingSecretToHex(pairingSecret),
        nodeId,
        role
      })
    });
    const body = await res.json();
    if (!res.ok) {
      throw new Error(body.error ?? "pairing-failed");
    }
    sessionId = body.sessionId;
    serverNodeId = body.serverNodeId;
    sessionKey = deriveSessionKey(pairingSecret, sessionId);
    return { sessionId, serverNodeId, serverRole: body.serverRole };
  }

  function headers() {
    if (!sessionId) throw new Error("Cliente no emparejado");
    return {
      "content-type": "application/json",
      "x-kort-sync-session": sessionId
    };
  }

  async function push(records) {
    if (!sessionKey) throw new Error("Cliente no emparejado");
    seq = nextSeq(seq);
    const envelope = sealMessage(sessionKey, nodeId, seq, { type: "push", records });
    const res = await fetchImpl(`${baseUrl}${SYNC_PREFIX}/push`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ peerNodeId: nodeId, envelope })
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "push-failed");
    return body;
  }

  async function pull() {
    if (!sessionKey) throw new Error("Cliente no emparejado");
    seq = nextSeq(seq);
    const envelope = sealMessage(sessionKey, nodeId, seq, { type: "pull-request" });
    const res = await fetchImpl(`${baseUrl}${SYNC_PREFIX}/pull`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ peerNodeId: nodeId, envelope })
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "pull-failed");
    const reply = body.envelope;
    replay.assertFresh(serverNodeId, reply.seq, reply.nonce);
    const plain = openMessage(sessionKey, serverNodeId, reply);
    return plain.records ?? [];
  }

  async function health() {
    const res = await fetchImpl(`${baseUrl}${SYNC_PREFIX}/health`);
    return res.json();
  }

  return {
    pair,
    push,
    pull,
    health,
    getSession() {
      return { sessionId, sessionKey, serverNodeId };
    }
  };
}