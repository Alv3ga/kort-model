import { DEVICE_ROLES, DEVICE_SYNC_PROTOCOL } from "./constants.mjs";
import { generateX25519KeyPair, macConfirm, randomId } from "./crypto.mjs";
import { openEnvelope, sealEnvelope } from "./envelope.mjs";
import {
  assertSasMatch,
  beginPairingOffer,
  completeHandshakeMaterial,
  createIdentity,
  verifyPeerConfirm
} from "./pairing.mjs";
import { createReplayGuard } from "./replay.mjs";
import { createContinuityStore } from "./store.mjs";
import { createMemoryBus } from "./transport.mjs";

function assertRole(role) {
  if (!DEVICE_ROLES.includes(role)) {
    throw new Error(`Rol de dispositivo no válido: ${role}`);
  }
}

/**
 * Nodo Acer o Pixel. El transporte se inyecta; por defecto no abre sockets.
 */
export function createDeviceNode(options = {}) {
  const role = options.role ?? "acer";
  assertRole(role);
  const deviceId = options.deviceId ?? `${role}-virtual`;
  const now = options.now ?? (() => new Date().toISOString());
  const nowMs = options.nowMs ?? (() => Date.now());
  const identity = options.identity ?? createIdentity(role);
  const store = createContinuityStore({ deviceId, now });
  const replay = createReplayGuard();

  let state = "disconnected";
  /** @type {ReturnType<beginPairingOffer>|null} */
  let offer = null;
  /** @type {null | {
   *   pairingId: string,
   *   peerDeviceId: string,
   *   peerRole: string,
   *   peerIdentityPublicB64: string,
   *   peerEphemeralPublicB64: string,
   *   localEphemeral: ReturnType<typeof createIdentity> extends never ? never : any,
   *   material: ReturnType<typeof completeHandshakeMaterial>,
   *   sessionId: string
   * }} */
  let pending = null;
  /** @type {null | {
   *   sessionId: string,
   *   epoch: number,
   *   sessionKey: Buffer,
   *   peerDeviceId: string,
   *   peerRole: string,
   *   peerIdentityPublicB64: string,
   *   sendSeq: number
   * }} */
  let session = null;
  /** @type {Set<string>} */
  const revoked = new Set(options.revokedDeviceIds ?? []);
  /** @type {null | { send: (to: string, message: object) => Promise<any> }} */
  let transport = null;
  /** @type {object[]} */
  const inbox = [];
  let lastEnvelope = null;
  /** @type {null | { ephemeral: any, epoch: number }} */
  let pendingRotation = null;

  function setState(next) {
    state = next;
  }

  function requireTransport() {
    if (!transport) throw new Error("Transporte aislado no adjunto");
    return transport;
  }

  function assertNotRevoked(peerId) {
    if (revoked.has(peerId) || state === "revoked") {
      throw new Error("Dispositivo revocado");
    }
  }

  function attachTransport(next) {
    transport = next;
  }

  function beginPairingOfferLocal(ttlMs) {
    if (session) throw new Error("Ya existe una sesión emparejada");
    offer = beginPairingOffer({
      deviceId,
      role,
      identity: identity.identity,
      ttlMs,
      nowMs: nowMs()
    });
    setState("pairing");
    return {
      protocol: DEVICE_SYNC_PROTOCOL,
      pairingId: offer.pairingId,
      deviceId,
      role,
      identityPublicB64: offer.identityPublicB64,
      ephemeralPublicB64: offer.ephemeralPublicB64,
      expiresAt: offer.expiresAt
    };
  }

  function publicOffer() {
    if (!offer) return null;
    return {
      protocol: DEVICE_SYNC_PROTOCOL,
      pairingId: offer.pairingId,
      deviceId,
      role,
      identityPublicB64: offer.identityPublicB64,
      ephemeralPublicB64: offer.ephemeralPublicB64,
      expiresAt: offer.expiresAt
    };
  }

  async function requestPairing(remoteOffer) {
    if (!remoteOffer?.pairingId) throw new Error("Oferta de emparejamiento ausente");
    if (remoteOffer.expiresAt && nowMs() >= remoteOffer.expiresAt) {
      throw new Error("Oferta de emparejamiento expirada");
    }
    assertNotRevoked(remoteOffer.deviceId);
    const localEph = beginPairingOffer({
      deviceId,
      role,
      identity: identity.identity,
      nowMs: nowMs()
    });
    offer = localEph;
    const sessionId = randomId("sess");
    const material = completeHandshakeMaterial({
      localRole: role,
      localIdentity: identity.identity,
      localEphemeral: localEph.ephemeral,
      peerIdentityPublicB64: remoteOffer.identityPublicB64,
      peerEphemeralPublicB64: remoteOffer.ephemeralPublicB64,
      pairingId: remoteOffer.pairingId,
      sessionId,
      epoch: 1
    });
    pending = {
      pairingId: remoteOffer.pairingId,
      peerDeviceId: remoteOffer.deviceId,
      peerRole: remoteOffer.role,
      peerIdentityPublicB64: remoteOffer.identityPublicB64,
      peerEphemeralPublicB64: remoteOffer.ephemeralPublicB64,
      localEphemeral: localEph.ephemeral,
      material,
      sessionId
    };
    setState("awaiting_verification");
    const reply = await requireTransport().send(remoteOffer.deviceId, {
      type: "pair_hello",
      protocol: DEVICE_SYNC_PROTOCOL,
      pairingId: remoteOffer.pairingId,
      sessionId,
      from: deviceId,
      role,
      identityPublicB64: identity.identityPublicB64,
      ephemeralPublicB64: localEph.ephemeralPublicB64
    });
    if (!reply || reply.type !== "pair_accept") {
      throw new Error("Aceptación de emparejamiento ausente");
    }
    if (reply.sessionId !== sessionId) throw new Error("Sesión de emparejamiento no coincide");
    return {
      sas: material.sas,
      sessionId,
      peerDeviceId: remoteOffer.deviceId
    };
  }

  function pendingSas() {
    return pending?.material.sas ?? null;
  }

  async function confirmPairing(presentedSas) {
    if (session && !pending) {
      return { sessionId: session.sessionId, peerDeviceId: session.peerDeviceId };
    }
    if (!pending) throw new Error("No hay emparejamiento pendiente");
    assertSasMatch(pending.material.sas, presentedSas);
    const mac = macConfirm(pending.material.confirmKey, pending.material.sas, deviceId);
    const shouldNotifyPeer = !session;
    if (shouldNotifyPeer && pending.peerRole === "acer") {
      const reply = await requireTransport().send(pending.peerDeviceId, {
        type: "pair_confirm",
        pairingId: pending.pairingId,
        sessionId: pending.sessionId,
        from: deviceId,
        sas: presentedSas,
        mac
      });
      if (!reply?.ok) throw new Error("Confirmación remota rechazada");
    }
    session = {
      sessionId: pending.sessionId,
      epoch: 1,
      sessionKey: pending.material.sessionKey,
      peerDeviceId: pending.peerDeviceId,
      peerRole: pending.peerRole,
      peerIdentityPublicB64: pending.peerIdentityPublicB64,
      sendSeq: 0
    };
    pending = null;
    offer = null;
    setState("paired");
    return { sessionId: session.sessionId, peerDeviceId: session.peerDeviceId };
  }

  function handlePairHello(from, message) {
    if (!offer || !offer.isValid(nowMs())) {
      throw new Error("pairing-unavailable");
    }
    if (message.pairingId !== offer.pairingId) {
      throw new Error("pairing-id-mismatch");
    }
    assertNotRevoked(from);
    const sessionId = message.sessionId ?? randomId("sess");
    const material = completeHandshakeMaterial({
      localRole: role,
      localIdentity: identity.identity,
      localEphemeral: offer.ephemeral,
      peerIdentityPublicB64: message.identityPublicB64,
      peerEphemeralPublicB64: message.ephemeralPublicB64,
      pairingId: offer.pairingId,
      sessionId,
      epoch: 1
    });
    pending = {
      pairingId: offer.pairingId,
      peerDeviceId: from,
      peerRole: message.role,
      peerIdentityPublicB64: message.identityPublicB64,
      peerEphemeralPublicB64: message.ephemeralPublicB64,
      localEphemeral: offer.ephemeral,
      material,
      sessionId
    };
    setState("awaiting_verification");
    return {
      type: "pair_accept",
      pairingId: offer.pairingId,
      sessionId,
      from: deviceId,
      role,
      identityPublicB64: identity.identityPublicB64,
      ephemeralPublicB64: offer.ephemeralPublicB64
    };
  }

  function handlePairConfirm(from, message) {
    if (!pending || pending.peerDeviceId !== from) {
      throw new Error("not-paired");
    }
    assertSasMatch(pending.material.sas, message.sas);
    verifyPeerConfirm({
      confirmKey: pending.material.confirmKey,
      sas: pending.material.sas,
      peerDeviceId: from,
      peerMac: message.mac
    });
    session = {
      sessionId: pending.sessionId,
      epoch: 1,
      sessionKey: pending.material.sessionKey,
      peerDeviceId: pending.peerDeviceId,
      peerRole: pending.peerRole,
      peerIdentityPublicB64: pending.peerIdentityPublicB64,
      sendSeq: 0
    };
    pending = null;
    offer = null;
    setState("paired");
    return { ok: true, sessionId: session.sessionId };
  }

  function requireSession() {
    if (!session) throw new Error("Dispositivo no emparejado");
    assertNotRevoked(session.peerDeviceId);
    return session;
  }

  async function sendSecure(plain) {
    const live = requireSession();
    live.sendSeq += 1;
    const envelope = sealEnvelope({
      sessionKey: live.sessionKey,
      sessionId: live.sessionId,
      epoch: live.epoch,
      from: deviceId,
      to: live.peerDeviceId,
      seq: live.sendSeq,
      plain
    });
    lastEnvelope = envelope;
    const reply = await requireTransport().send(live.peerDeviceId, envelope);
    if (reply?.type === "secure") {
      return openIncomingSecure(live.peerDeviceId, reply);
    }
    return reply;
  }

  function openIncomingSecure(from, envelope) {
    const live = requireSession();
    if (envelope.from !== from || from !== live.peerDeviceId) {
      throw new Error("Emisor no emparejado");
    }
    if (envelope.sessionId !== live.sessionId) {
      throw new Error("session-mismatch");
    }
    if (envelope.epoch !== live.epoch) {
      throw new Error("Época de clave no vigente");
    }
    let plain;
    try {
      plain = openEnvelope({
        sessionKey: live.sessionKey,
        envelope,
        expectedTo: deviceId
      });
    } catch {
      throw new Error("Manipulación detectada");
    }
    replay.assertFresh({
      sessionId: live.sessionId,
      peerId: from,
      seq: envelope.seq,
      nonce: envelope.nonce
    });
    return plain;
  }

  function applyEvents(events) {
    const applied = [];
    for (const event of events ?? []) {
      applied.push({ eventId: event.eventId, ...store.applyRemoteEvent(event) });
    }
    return applied;
  }

  async function handleSecure(from, envelope) {
    const plain = openIncomingSecure(from, envelope);
    inbox.push(plain);
    switch (plain.type) {
      case "sync_offer": {
        setState("syncing");
        const events = store.exportEventsSince(plain.cursors ?? {});
        const live = requireSession();
        live.sendSeq += 1;
        const reply = sealEnvelope({
          sessionKey: live.sessionKey,
          sessionId: live.sessionId,
          epoch: live.epoch,
          from: deviceId,
          to: live.peerDeviceId,
          seq: live.sendSeq,
          plain: {
            type: "sync_events",
            events,
            cursors: store.snapshotCursors()
          }
        });
        lastEnvelope = reply;
        setState("paired");
        return reply;
      }
      case "sync_events": {
        applyEvents(plain.events);
        return { ok: true, type: "sync_ack", cursors: store.snapshotCursors() };
      }
      case "sync_ack": {
        return { ok: true };
      }
      case "rotate": {
        const live = requireSession();
        const nextEpoch = live.epoch + 1;
        if (plain.epoch !== nextEpoch) throw new Error("Época de rotación no válida");
        const localEph = generateX25519KeyPair();
        const material = completeHandshakeMaterial({
          localRole: role,
          localIdentity: identity.identity,
          localEphemeral: localEph,
          peerIdentityPublicB64: live.peerIdentityPublicB64,
          peerEphemeralPublicB64: plain.ephemeralPublicB64,
          pairingId: live.sessionId,
          sessionId: live.sessionId,
          epoch: nextEpoch
        });
        live.sendSeq += 1;
        const reply = sealEnvelope({
          sessionKey: live.sessionKey,
          sessionId: live.sessionId,
          epoch: live.epoch,
          from: deviceId,
          to: live.peerDeviceId,
          seq: live.sendSeq,
          plain: {
            type: "rotate_ack",
            epoch: nextEpoch,
            ephemeralPublicB64: localEph.publicB64
          }
        });
        live.sessionKey = material.sessionKey;
        live.epoch = nextEpoch;
        live.sendSeq = 0;
        replay.resetSession(live.sessionId);
        pendingRotation = null;
        return reply;
      }
      case "rotate_ack": {
        return { ok: true, epoch: plain.epoch };
      }
      case "revoke": {
        revoked.add(from);
        session = null;
        setState("revoked");
        return { ok: true, revoked: true };
      }
      case "resume": {
        return { ok: true, cursors: store.snapshotCursors(), epoch: session.epoch };
      }
      default: {
        throw new Error(`Tipo seguro no soportado: ${plain.type}`);
      }
    }
  }

  async function onMessage(from, message) {
    if (revoked.has(from) || state === "revoked") {
      throw new Error("Dispositivo revocado");
    }
    switch (message?.type) {
      case "pair_hello":
        return handlePairHello(from, message);
      case "pair_accept":
        return message;
      case "pair_confirm":
        return handlePairConfirm(from, message);
      case "secure":
        return handleSecure(from, message);
      default:
        throw new Error("Mensaje de enlace no válido");
    }
  }

  async function syncWithPeer() {
    requireSession();
    setState("syncing");
    const offerReply = await sendSecure({
      type: "sync_offer",
      cursors: store.snapshotCursors()
    });
    if (offerReply?.type === "sync_events") {
      applyEvents(offerReply.events);
    }
    const outbound = store.exportEventsSince(offerReply?.cursors ?? {});
    if (outbound.length > 0) {
      await sendSecure({
        type: "sync_events",
        events: outbound,
        cursors: store.snapshotCursors()
      });
    }
    setState("paired");
    return {
      cursors: store.snapshotCursors(),
      records: store.allRecords()
    };
  }

  async function rotateKeys() {
    const live = requireSession();
    const ephemeral = generateX25519KeyPair();
    const nextEpoch = live.epoch + 1;
    pendingRotation = { ephemeral, epoch: nextEpoch };
    const peerReply = await sendSecure({
      type: "rotate",
      epoch: nextEpoch,
      ephemeralPublicB64: ephemeral.publicB64
    });
    if (peerReply?.type !== "rotate_ack" || !peerReply.ephemeralPublicB64) {
      throw new Error("Rotación de claves no confirmada");
    }
    const material = completeHandshakeMaterial({
      localRole: role,
      localIdentity: identity.identity,
      localEphemeral: ephemeral,
      peerIdentityPublicB64: live.peerIdentityPublicB64,
      peerEphemeralPublicB64: peerReply.ephemeralPublicB64,
      pairingId: live.sessionId,
      sessionId: live.sessionId,
      epoch: nextEpoch
    });
    live.sessionKey = material.sessionKey;
    live.epoch = nextEpoch;
    live.sendSeq = 0;
    replay.resetSession(live.sessionId);
    pendingRotation = null;
    return { epoch: live.epoch };
  }

  function revokeDevice(peerId) {
    revoked.add(peerId);
    if (session?.peerDeviceId === peerId) {
      session = null;
    }
    pending = null;
    offer = null;
    setState("revoked");
  }

  async function notifyRevocation() {
    if (!session) {
      setState("revoked");
      return;
    }
    try {
      await sendSecure({ type: "revoke", reason: "lost-device" });
    } catch {
      // El par puede estar fuera de alcance; la revocación local prevalece.
    }
    revokeDevice(session?.peerDeviceId ?? "");
  }

  function put(collection, input) {
    return store.put(collection, input);
  }

  return {
    deviceId,
    role,
    store,
    identityPublicB64: identity.identityPublicB64,
    get state() {
      return state;
    },
    get session() {
      return session
        ? {
            sessionId: session.sessionId,
            epoch: session.epoch,
            peerDeviceId: session.peerDeviceId
          }
        : null;
    },
    attachTransport,
    beginPairingOffer: beginPairingOfferLocal,
    publicOffer,
    requestPairing,
    pendingSas,
    confirmPairing,
    onMessage,
    sendSecure,
    syncWithPeer,
    rotateKeys,
    revokeDevice,
    notifyRevocation,
    put,
    get: (collection, id) => store.get(collection, id),
    list: (collection) => store.list(collection),
    lastEnvelope: () => lastEnvelope,
    inbox: () => inbox.slice(),
    revokedIds: () => [...revoked],
    isPaired: () => Boolean(session) && state !== "revoked"
  };
}

export function createAcerDevice(options = {}) {
  return createDeviceNode({ ...options, role: "acer", deviceId: options.deviceId ?? "acer-virtual" });
}

export function createPixelDevice(options = {}) {
  return createDeviceNode({ ...options, role: "pixel", deviceId: options.deviceId ?? "pixel-virtual" });
}

/**
 * Laboratorio aislado Acer virtual ↔ Pixel virtual en memoria.
 */
export function createIsolatedDeviceFabric(options = {}) {
  const bus = createMemoryBus();
  const acer = createAcerDevice(options.acer);
  const pixel = createPixelDevice(options.pixel);
  /** @type {Map<string, ReturnType<typeof createDeviceNode>>} */
  const nodes = new Map([
    [acer.deviceId, acer],
    [pixel.deviceId, pixel]
  ]);

  function wire(node) {
    bus.register(node.deviceId, (from, message) => node.onMessage(from, message));
    node.attachTransport({
      send: (to, message) => bus.deliver(node.deviceId, to, message)
    });
  }

  wire(acer);
  wire(pixel);

  function addNode(node) {
    nodes.set(node.deviceId, node);
    wire(node);
    return node;
  }

  async function pairVerified({ confirmer } = {}) {
    const offer = acer.beginPairingOffer();
    const pendingPixel = await pixel.requestPairing(offer);
    const sasAcer = acer.pendingSas();
    const sasPixel = pixel.pendingSas();
    if (!sasAcer || sasAcer !== sasPixel) {
      throw new Error("SAS de emparejamiento divergente");
    }
    if (typeof confirmer === "function") {
      const accepted = await confirmer({ sasAcer, sasPixel });
      if (!accepted) throw new Error("Emparejamiento no verificado por el humano");
    }
    await pixel.confirmPairing(sasPixel);
    if (!acer.isPaired()) {
      await acer.confirmPairing(sasAcer);
    }
    return { sas: sasAcer, sessionId: acer.session?.sessionId };
  }

  async function syncBoth() {
    await pixel.syncWithPeer();
    await acer.syncWithPeer();
    await pixel.syncWithPeer();
  }

  return {
    bus,
    acer,
    pixel,
    addNode,
    pairVerified,
    syncBoth,
    cut: () => bus.cut(),
    restore: () => bus.restore(),
    isConnected: () => bus.isConnected()
  };
}
