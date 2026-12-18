import http from "node:http";
import { deriveSessionKey, createReplayGuard, secretsEqual } from "./crypto.mjs";
import { SYNC_PREFIX } from "./constants.mjs";
import { buildHealthPayload, openMessage, sealMessage } from "./protocol.mjs";
import { pairingSecretFromHex } from "./pairing.mjs";

function readJsonBody(request, limit = 512_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Cuerpo demasiado grande"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8") || "{}";
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("JSON no válido"));
      }
    });
    request.on("error", reject);
  });
}

function sendJson(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload)
  });
  response.end(payload);
}

/**
 * @param {Object} options
 * @param {string} [options.host]
 * @param {number} [options.port]
 * @param {import('./node.mjs').SyncNodeInternal} options.node
 * @param {boolean} [options.allowLan]
 */
export function startSyncServer({ host = "127.0.0.1", port = 0, node, allowLan = false }) {
  if (host !== "127.0.0.1" && !allowLan) {
    throw new Error("Sync server solo en loopback (127.0.0.1) salvo allowLan explícito");
  }

  const replay = createReplayGuard();
  let outboundSeq = 0;

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", `http://${host}`);
      const path = url.pathname;

      if (request.method === "GET" && path === `${SYNC_PREFIX}/health`) {
        return sendJson(response, 200, buildHealthPayload(node));
      }

      if (request.method === "POST" && path === `${SYNC_PREFIX}/pair`) {
        const body = await readJsonBody(request);
        const offer = node.getPairingOffer();
        if (!offer || !offer.isValid()) {
          return sendJson(response, 410, { error: "pairing-unavailable" });
        }
        const secret = pairingSecretFromHex(body.pairingSecretHex ?? "");
        if (!secretsEqual(secret, offer.secret)) {
          return sendJson(response, 403, { error: "pairing-secret-mismatch" });
        }
        const session = node.completePairing({
          peerNodeId: body.nodeId,
          peerRole: body.role,
          pairingSecret: secret
        });
        return sendJson(response, 200, {
          sessionId: session.sessionId,
          serverNodeId: node.nodeId,
          serverRole: node.role
        });
      }

      if (!node.sessionKey) {
        return sendJson(response, 401, { error: "not-paired" });
      }

      const sessionHeader = request.headers["x-kort-sync-session"];
      if (sessionHeader !== node.sessionId) {
        return sendJson(response, 401, { error: "session-mismatch" });
      }

      const body = await readJsonBody(request);
      const envelope = body.envelope;
      if (!envelope) {
        return sendJson(response, 400, { error: "missing-envelope" });
      }

      const peerId = body.peerNodeId ?? "unknown";
      try {
        replay.assertFresh(peerId, envelope.seq, envelope.nonce);
      } catch (err) {
        return sendJson(response, 409, { error: err.message });
      }

      let plain;
      try {
        plain = openMessage(node.sessionKey, peerId, envelope);
      } catch {
        return sendJson(response, 400, { error: "decrypt-failed" });
      }

      if (request.method === "POST" && path === `${SYNC_PREFIX}/push`) {
        node.store.applyRemote(plain.records ?? []);
        node.store.markClean();
        node.setState("syncing");
        return sendJson(response, 200, { ok: true, applied: (plain.records ?? []).length });
      }

      if (request.method === "POST" && path === `${SYNC_PREFIX}/pull`) {
        const records = node.store.all();
        outboundSeq += 1;
        const replyPlain = { type: "pull-response", records };
        const replyEnv = sealMessage(node.sessionKey, node.nodeId, outboundSeq, replyPlain);
        return sendJson(response, 200, { envelope: replyEnv });
      }

      sendJson(response, 404, { error: "not-found" });
    } catch (err) {
      sendJson(response, 500, { error: err instanceof Error ? err.message : "error" });
    }
  });

  return new Promise((resolve, reject) => {
    server.listen(port, host, () => resolve(server));
    server.on("error", reject);
  });
}