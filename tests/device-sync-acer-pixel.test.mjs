import test from "node:test";
import assert from "node:assert/strict";
import {
  assertIsolatedBindHost,
  createIsolatedDeviceFabric,
  createPixelDevice,
  startLoopbackDeviceServer,
  tamperEnvelope
} from "../src/device-sync/index.mjs";
import { createReplayGuard } from "../src/device-sync/replay.mjs";
import { isAuthorizedMemory } from "../src/device-sync/filter.mjs";

function snapshotIds(node, collection) {
  return node.list(collection).map((r) => r.id).sort();
}

test("emparejamiento verificado Acer virtual ↔ Pixel virtual con SAS coincidente", async () => {
  const fabric = createIsolatedDeviceFabric();
  const paired = await fabric.pairVerified();
  assert.match(paired.sas, /^\d{6}$/);
  assert.equal(fabric.acer.isPaired(), true);
  assert.equal(fabric.pixel.isPaired(), true);
  assert.equal(fabric.acer.session.peerDeviceId, fabric.pixel.deviceId);
  assert.equal(fabric.pixel.session.peerDeviceId, fabric.acer.deviceId);
  assert.equal(fabric.acer.state, "paired");
});

test("el humano puede rechazar el emparejamiento si el SAS no se confirma", async () => {
  const fabric = createIsolatedDeviceFabric();
  await assert.rejects(
    () => fabric.pairVerified({ confirmer: async () => false }),
    /no verificado/
  );
  assert.equal(fabric.acer.isPaired(), false);
  assert.equal(fabric.pixel.isPaired(), false);
});

test("rechaza dispositivo no emparejado y oferta inexistente", async () => {
  const fabric = createIsolatedDeviceFabric();
  await fabric.pairVerified();
  const rogue = createPixelDevice({ deviceId: "pixel-rogue" });
  fabric.addNode(rogue);
  await assert.rejects(() => rogue.syncWithPeer(), /no emparejado/);
  await assert.rejects(
    () =>
      rogue.requestPairing({
        pairingId: "pair-falso",
        deviceId: fabric.acer.deviceId,
        role: "acer",
        identityPublicB64: fabric.acer.identityPublicB64,
        ephemeralPublicB64: fabric.acer.identityPublicB64,
        expiresAt: Date.now() + 60_000
      }),
    /pairing-unavailable|emparejamiento|no válido|Manipulación|Clave pública/i
  );
  await assert.rejects(
    () => fabric.acer.onMessage(rogue.deviceId, { type: "secure", from: rogue.deviceId }),
    /no emparejado|Sobre seguro|revocado|Emisor/i
  );
});

test("detecta manipulación del sobre autenticado", async () => {
  const fabric = createIsolatedDeviceFabric();
  await fabric.pairVerified();
  fabric.cut();
  await assert.rejects(() => fabric.pixel.sendSecure({ type: "resume" }), /network-cut/);
  const envelope = fabric.pixel.lastEnvelope();
  fabric.restore();
  const tampered = tamperEnvelope(envelope);
  await assert.rejects(
    () => fabric.acer.onMessage(fabric.pixel.deviceId, tampered),
    /Manipulación detectada/
  );
  const opened = await fabric.acer.onMessage(fabric.pixel.deviceId, envelope);
  assert.equal(opened.ok, true);
});

test("detecta replay y secuencia no creciente", async () => {
  const fabric = createIsolatedDeviceFabric();
  await fabric.pairVerified();
  fabric.cut();
  await assert.rejects(() => fabric.pixel.sendSecure({ type: "resume" }), /network-cut/);
  const envelope = fabric.pixel.lastEnvelope();
  fabric.restore();
  const first = await fabric.acer.onMessage(fabric.pixel.deviceId, envelope);
  assert.equal(first.ok, true);
  await assert.rejects(
    () => fabric.acer.onMessage(fabric.pixel.deviceId, envelope),
    /Replay|Secuencia anti-replay/
  );

  const guard = createReplayGuard();
  guard.assertFresh({ sessionId: "s", peerId: "p", seq: 1, nonce: "a".repeat(24) });
  assert.throws(
    () => guard.assertFresh({ sessionId: "s", peerId: "p", seq: 2, nonce: "a".repeat(24) }),
    /Replay/
  );
  assert.throws(
    () => guard.assertFresh({ sessionId: "s", peerId: "p", seq: 1, nonce: "b".repeat(24) }),
    /Secuencia/
  );
});

test("revoca un Pixel perdido y bloquea reconexión", async () => {
  const fabric = createIsolatedDeviceFabric();
  await fabric.pairVerified();
  fabric.acer.put("conversations", {
    id: "conv-1",
    payload: { title: "Nota sintética", body: "hola laboratorio" }
  });
  await fabric.syncBoth();
  assert.equal(fabric.pixel.get("conversations", "conv-1")?.payload.title, "Nota sintética");

  fabric.acer.revokeDevice(fabric.pixel.deviceId);
  assert.equal(fabric.acer.state, "revoked");
  await assert.rejects(() => fabric.pixel.syncWithPeer(), /revocado/);
  await assert.rejects(
    () => fabric.pixel.sendSecure({ type: "resume" }),
    /revocado|no emparejado/
  );
});

test("reconexión tras corte de red no duplica ni pierde eventos", async () => {
  const fabric = createIsolatedDeviceFabric();
  await fabric.pairVerified();

  fabric.acer.put("reminders", {
    id: "rem-1",
    payload: { text: "Llamar al laboratorio", due: "2026-12-20T09:00:00.000Z" }
  });
  fabric.pixel.put("agenda", {
    id: "evt-1",
    payload: { title: "Revisión sintética", start: "2026-12-21T10:00:00.000Z" }
  });

  fabric.cut();
  await assert.rejects(() => fabric.syncBoth(), /network-cut/);
  assert.equal(fabric.pixel.get("reminders", "rem-1"), null);
  assert.equal(fabric.acer.get("agenda", "evt-1"), null);

  fabric.restore();
  await fabric.syncBoth();
  await fabric.syncBoth();

  assert.equal(fabric.pixel.get("reminders", "rem-1")?.payload.text, "Llamar al laboratorio");
  assert.equal(fabric.acer.get("agenda", "evt-1")?.payload.title, "Revisión sintética");
  assert.deepEqual(snapshotIds(fabric.acer, "reminders"), ["rem-1"]);
  assert.deepEqual(snapshotIds(fabric.pixel, "reminders"), ["rem-1"]);
  assert.deepEqual(snapshotIds(fabric.acer, "agenda"), ["evt-1"]);
  assert.deepEqual(snapshotIds(fabric.pixel, "agenda"), ["evt-1"]);
  assert.equal(fabric.acer.store.appliedEventIds().size, fabric.pixel.store.appliedEventIds().size);
});

test("filtra memoria no autorizada, privada y secretos", async () => {
  const fabric = createIsolatedDeviceFabric();
  await fabric.pairVerified();

  fabric.acer.put("memory", {
    id: "mem-ok",
    payload: { note: "Preferencia de idioma: español" },
    syncable: true,
    authorized: true
  });
  fabric.acer.put("memory", {
    id: "mem-privada",
    payload: { note: "Diario no compartido" },
    syncable: false,
    authorized: false,
    private: true
  });
  fabric.acer.put("memory", {
    id: "mem-secreto",
    payload: { token: "fixture-no-real" },
    syncable: true,
    authorized: true,
    secret: true
  });
  fabric.acer.put("memory", {
    id: "mem-sin-marca",
    payload: { note: "Sin marca explícita" }
  });

  assert.equal(isAuthorizedMemory(fabric.acer.get("memory", "mem-ok")), true);
  assert.equal(isAuthorizedMemory(fabric.acer.get("memory", "mem-privada")), false);

  await fabric.syncBoth();

  assert.equal(fabric.pixel.get("memory", "mem-ok")?.payload.note, "Preferencia de idioma: español");
  assert.equal(fabric.pixel.get("memory", "mem-privada"), null);
  assert.equal(fabric.pixel.get("memory", "mem-secreto"), null);
  assert.equal(fabric.pixel.get("memory", "mem-sin-marca"), null);
  assert.deepEqual(snapshotIds(fabric.pixel, "memory"), ["mem-ok"]);
});

test("continuidad de conversaciones, notificaciones y trabajos kort_jobs", async () => {
  const fabric = createIsolatedDeviceFabric();
  await fabric.pairVerified();

  fabric.acer.put("conversations", {
    id: "conv-lab",
    payload: { title: "Hilo sintético", turns: 2 }
  });
  fabric.pixel.put("notifications", {
    id: "ntf-1",
    payload: { title: "Aviso local", priority: "normal" }
  });
  fabric.acer.put("jobs", {
    id: "job-mision-1",
    payload: { name: "mision-sintetica", state: "running", checkpoint: { step: 1 } }
  });

  await fabric.syncBoth();

  assert.equal(fabric.pixel.get("conversations", "conv-lab")?.payload.turns, 2);
  assert.equal(fabric.acer.get("notifications", "ntf-1")?.payload.priority, "normal");
  assert.equal(fabric.pixel.get("jobs", "job-mision-1")?.payload.state, "running");

  fabric.pixel.put("jobs", {
    id: "job-mision-1",
    payload: { name: "mision-sintetica", state: "waiting_human", checkpoint: { step: 2 } }
  });
  await fabric.syncBoth();
  assert.equal(fabric.acer.get("jobs", "job-mision-1")?.payload.state, "waiting_human");
  assert.equal(fabric.acer.get("jobs", "job-mision-1")?.payload.checkpoint.step, 2);
});

test("rotación de claves mantiene el canal y rechaza época antigua", async () => {
  const fabric = createIsolatedDeviceFabric();
  await fabric.pairVerified();
  assert.equal(fabric.acer.session.epoch, 1);
  fabric.cut();
  await assert.rejects(() => fabric.pixel.sendSecure({ type: "resume" }), /network-cut/);
  const stale = fabric.pixel.lastEnvelope();
  fabric.restore();

  const rotated = await fabric.acer.rotateKeys();
  assert.equal(rotated.epoch, 2);
  assert.equal(fabric.pixel.session.epoch, 2);

  await assert.rejects(
    () => fabric.acer.onMessage(fabric.pixel.deviceId, stale),
    /Época de clave no vigente|Manipulación|session-mismatch/
  );

  fabric.acer.put("conversations", {
    id: "conv-rot",
    payload: { title: "Tras rotación" }
  });
  await fabric.syncBoth();
  assert.equal(fabric.pixel.get("conversations", "conv-rot")?.payload.title, "Tras rotación");
});

test("el enlace rechaza bind público y solo admite loopback aislado", async () => {
  assert.equal(assertIsolatedBindHost("127.0.0.1"), "127.0.0.1");
  assert.throws(() => assertIsolatedBindHost("0.0.0.0"), /todas las interfaces/);
  assert.throws(() => assertIsolatedBindHost("8.8.8.8"), /loopback o LAN aislada/);
  assert.throws(() => assertIsolatedBindHost("192.168.1.20"), /loopback o LAN aislada/);
  assert.equal(
    assertIsolatedBindHost("192.168.1.20", { allowIsolatedLan: true }),
    "192.168.1.20"
  );

  const server = await startLoopbackDeviceServer({
    host: "127.0.0.1",
    port: 0,
    onMessage: async () => ({ ok: true })
  });
  const addr = server.address();
  assert.equal(addr.address, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});
