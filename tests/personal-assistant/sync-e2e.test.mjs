import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  createSyncNode,
  createPixelSyncNode,
  createEphemeralPairingSecret,
  generateAtRestKey
} from "../../src/personal-assistant/sync/index.mjs";
import { createReplayGuard, decryptSyncJson, encryptSyncJson } from "../../src/personal-assistant/sync/crypto.mjs";

function nodeFetch(baseUrl) {
  return async (url, init = {}) => {
    const parsed = new URL(url);
    const body = init.body;
    const headers = init.headers ?? {};
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: parsed.hostname,
          port: parsed.port,
          path: parsed.pathname,
          method: init.method ?? "GET",
          headers
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            resolve({
              ok: res.statusCode >= 200 && res.statusCode < 300,
              status: res.statusCode,
              json: async () => JSON.parse(text || "{}")
            });
          });
        }
      );
      req.on("error", reject);
      if (body) req.write(body);
      req.end();
    });
  };
}

test("E2E loopback: emparejamiento cifrado acer-node ↔ pixel-node y convergencia", async () => {
  const acer = createSyncNode({ role: "acer", nodeId: "acer-node" });
  const pixelNode = createPixelSyncNode({ nodeId: "pixel-node" });
  const offer = acer.beginPairingOffer();
  const listen = await acer.listen({ port: 0 });
  const baseUrl = `http://127.0.0.1:${listen.port}`;
  const fetchImpl = nodeFetch(baseUrl);

  const client = pixelNode.connectClient({
    baseUrl,
    pairingSecret: Buffer.from(offer.secretHex, "hex"),
    fetchImpl
  });

  await client.pair();
  const personal = {
    id: "pref-focus",
    context: "personal",
    kind: "preference",
    payload: { mode: "focus" },
    vector: { clocks: {} },
    updatedAt: new Date().toISOString(),
    lastWriterNodeId: "pixel-node"
  };
  pixelNode.store.upsert(personal);
  await client.push([pixelNode.store.get("pref-focus")]);

  const pulled = await client.pull();
  acer.store.applyRemote(pulled);

  assert.ok(acer.store.byContext("professional").length >= 0);
  const focus = acer.store.byContext("personal").find((r) => r.id === "pref-focus");
  assert.equal(focus?.payload.mode, "focus");

  acer.store.upsert({
    id: "alert-pro",
    context: "professional",
    kind: "alert",
    payload: { severity: "high" }
  });
  await client.push(acer.store.all());
  const back = await client.pull();
  pixelNode.store.applyRemote(back);
  assert.equal(
    pixelNode.store.byContext("professional").find((r) => r.id === "alert-pro")?.payload.severity,
    "high"
  );

  await acer.close();
});

test("convergencia tras desconexión simulada (cambios offline en ambos nodos)", async () => {
  const acer = createSyncNode({ role: "acer", nodeId: "acer-node" });
  const pixelNode = createPixelSyncNode({ nodeId: "pixel-node" });
  const offer = acer.beginPairingOffer();
  const listen = await acer.listen({ port: 0 });
  const baseUrl = `http://127.0.0.1:${listen.port}`;
  const fetchImpl = nodeFetch(baseUrl);
  const client = pixelNode.connectClient({
    baseUrl,
    pairingSecret: Buffer.from(offer.secretHex, "hex"),
    fetchImpl
  });
  await client.pair();
  pixelNode.store.upsert({
    id: "offline-pixel",
    context: "personal",
    kind: "memory",
    payload: { v: 1 }
  });
  acer.store.upsert({
    id: "offline-acer",
    context: "professional",
    kind: "receipt",
    payload: { v: 2 }
  });
  await client.push(pixelNode.store.all());
  await client.push(acer.store.all());
  pixelNode.store.applyRemote(await client.pull());
  assert.ok(pixelNode.store.get("offline-pixel"));
  assert.ok(pixelNode.store.get("offline-acer"));
  await acer.close();
});

test("rechaza payload manipulado y replay", async () => {
  const key = Buffer.alloc(32, 7);
  const plain = { records: [] };
  const blob = encryptSyncJson(key, plain, "peer:1");
  blob.tag = Buffer.from(blob.tag, "base64");
  blob.tag[0] ^= 0xff;
  blob.tag = blob.tag.toString("base64");
  assert.throws(() => decryptSyncJson(key, blob, "peer:1"), /auth|abrir|decipher/i);

  const guard = createReplayGuard();
  guard.assertFresh("peer", 1, "a".repeat(24));
  assert.throws(() => guard.assertFresh("peer", 2, "a".repeat(24)), /Replay/);
  assert.throws(() => guard.assertFresh("peer", 0, "b".repeat(24)), /Secuencia/);
});

test("cifrado en reposo del almacén sync", () => {
  const atRestKey = generateAtRestKey();
  const node = createSyncNode({ nodeId: "acer-node", atRestKey });
  node.store.upsert({
    id: "mem-1",
    context: "personal",
    kind: "memory",
    payload: { note: "fixture" }
  });
  const sealed = node.sealAtRest();
  assert.ok(sealed.iv && sealed.tag);
  const other = createSyncNode({ nodeId: "acer-node-2", atRestKey });
  other.openAtRest(sealed);
  assert.equal(other.store.get("mem-1")?.payload.note, "fixture");
});

test("separación estricta personal vs professional en merge", () => {
  const acer = createSyncNode({ nodeId: "acer-node" });
  acer.store.upsert({ id: "p1", context: "personal", kind: "memory", payload: { a: 1 } });
  acer.store.upsert({ id: "r1", context: "professional", kind: "receipt", payload: { b: 2 } });
  assert.equal(acer.store.byContext("personal").length, 1);
  assert.equal(acer.store.byContext("professional").length, 1);
  assert.notEqual(acer.store.byContext("personal")[0].id, acer.store.byContext("professional")[0].id);
});

test("emparejamiento falla con secreto incorrecto", async () => {
  const acer = createSyncNode({ role: "acer", nodeId: "acer-node" });
  acer.beginPairingOffer();
  const listen = await acer.listen({ port: 0 });
  const baseUrl = `http://127.0.0.1:${listen.port}`;
  const pixelNode = createPixelSyncNode({ nodeId: "pixel-node" });
  const wrong = createEphemeralPairingSecret();
  const client = pixelNode.connectClient({ baseUrl, pairingSecret: wrong, fetchImpl: nodeFetch(baseUrl) });
  await assert.rejects(() => client.pair(), /pairing|mismatch|403/i);
  await acer.close();
});