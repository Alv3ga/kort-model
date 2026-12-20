/**
 * Fachada unificada ejecutable de Kort.
 * Importa y verifica en un único proceso que los subsistemas del sprint conviven
 * sin colisiones. No sustituye los motores aislados: los registra y los ejercita.
 */
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COMPANION_STATES } from "./desktop-companion/constants.mjs";
import {
  FRENTE_I_PRESENCE_CAPABILITIES,
  PRESENCE_CAPABILITY_TO_ENGINE,
  engineStateFromPresenceCapability
} from "./kort-presence.mjs";
import { WINDOWS_COMPANION_STATES } from "./kort-runtime-states.mjs";
import { MEMORY_PURGE_REDACTED, openMemory } from "./memory-store.mjs";
import { isSealed } from "./seal.mjs";
import { openLongitudinalProfile } from "./longitudinal/index.mjs";
import { createProactiveCompanion } from "./proactive/index.mjs";
import {
  DEFAULT_LOCAL_VOICE_PRIVACY,
  PRIMARY_VOICE_LOCALE,
  SUPPORTED_VOICE_LOCALES,
  createLocalVoiceConversation,
  getExistingMultimodalCapabilities
} from "./voice/index.mjs";
import { createPrivacyCoordinator, DELETION_LEVEL, FORENSIC_DESTRUCTION } from "./privacy/index.mjs";
import { createKortiaFinanceBridge } from "./mission/kortia-finance-bridge.mjs";
import { DEFAULT_WEALTHOS_URL } from "./mission/wealthos-invoice-contract.mjs";
import { startWealthOsStubServer } from "./mission/wealthos-stub-server.mjs";
import {
  DEVICE_SYNC_PROTOCOL,
  assertIsolatedBindHost,
  createIsolatedDeviceFabric
} from "./device-sync/index.mjs";
import { describeLocalRoutingPolicy } from "./llm/local-model-router.mjs";
import { GUARDIAN_COVERED_FAILURES } from "./llm/deterministic-guardian.mjs";
import {
  DESIGN_SYSTEM_STATES,
  STATE_PRIORITY_ORDER
} from "./kort-identity/state-event-contract.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MOTION_DIR = path.join(ROOT, "apps/desktop-windows/assets/kort-original/motion");
const IDENTITY_MANIFEST = path.join(ROOT, "apps/desktop-windows/assets/kort-original/MANIFEST.json");

export const UNIFIED_RUNTIME_ID = "kort-unified-runtime-v1";

export const UNIFIED_SUBSYSTEMS = Object.freeze([
  {
    id: "identidad",
    frente: "I",
    title: "Identidad original de Kort y 9 estados visuales",
    modules: ["src/kort-presence.mjs", "src/kort-runtime-states.mjs", "src/kort-identity/states.mjs"]
  },
  {
    id: "memoria_privacidad",
    frente: "C",
    title: "Memoria cifrada, purga verificable y privacidad multi-superficie",
    modules: ["src/memory-store.mjs", "src/seal.mjs", "src/privacy/index.mjs"]
  },
  {
    id: "longitudinal",
    frente: "B",
    title: "Inteligencia longitudinal y perfil dinámico",
    modules: ["src/longitudinal/index.mjs"]
  },
  {
    id: "proactividad",
    frente: "D",
    title: "Proactividad y acompañamiento",
    modules: ["src/proactive/index.mjs"]
  },
  {
    id: "voz_multimodal",
    frente: "E",
    title: "Voz local Windows fail-closed y multimodalidad",
    modules: ["src/voice/index.mjs"]
  },
  {
    id: "wealthos",
    frente: "F",
    title: "Puente dinámico WealthOs",
    modules: ["src/mission/kortia-finance-bridge.mjs", "src/mission/wealthos-finance-client.mjs"]
  },
  {
    id: "device_sync",
    frente: "J",
    title: "Protocolo cifrado Acer ↔ Pixel",
    modules: ["src/device-sync/index.mjs"]
  }
]);

async function modulePresent(relativePath) {
  try {
    await access(path.join(ROOT, relativePath));
    return true;
  } catch {
    return false;
  }
}

/**
 * Inventario de solo lectura de los subsistemas presentes en este árbol.
 * No abre almacenes ni arranca servidores.
 */
export async function listUnifiedCapabilities() {
  const subsystems = [];
  for (const entry of UNIFIED_SUBSYSTEMS) {
    const present = [];
    for (const modulePath of entry.modules) {
      present.push({ path: modulePath, exists: await modulePresent(modulePath) });
    }
    subsystems.push({
      id: entry.id,
      frente: entry.frente,
      title: entry.title,
      active: present.every((item) => item.exists),
      modules: present
    });
  }
  return {
    runtime: UNIFIED_RUNTIME_ID,
    host: "127.0.0.1",
    readOnly: true,
    identity: {
      original: true,
      presenceCapabilities: [...FRENTE_I_PRESENCE_CAPABILITIES]
    },
    voice: {
      localOnly: DEFAULT_LOCAL_VOICE_PRIVACY.localOnly === true,
      locales: [...SUPPORTED_VOICE_LOCALES]
    },
    wealthos: {
      defaultUrl: DEFAULT_WEALTHOS_URL,
      loopbackOnly: true
    },
    deviceSync: {
      protocol: DEVICE_SYNC_PROTOCOL,
      bind: "loopback-or-isolated-lan"
    },
    privacy: {
      deletionLevel: DELETION_LEVEL,
      forensicDestruction: FORENSIC_DESTRUCTION
    },
    llm: {
      ...describeLocalRoutingPolicy(),
      guardianFailures: [...GUARDIAN_COVERED_FAILURES]
    },
    stateEvents: {
      canonicalStates: [...DESIGN_SYSTEM_STATES],
      priorityOrder: [...STATE_PRIORITY_ORDER],
      realSignalRequired: false,
      realSignalOnlyWhenProvenanceReal: true,
      signalProvenanceRequired: true,
      endpoints: ["GET /estado-kort", "GET /eventos-estado", "POST /accion-kort"]
    },
    subsystems,
    activeCount: subsystems.filter((item) => item.active).length
  };
}

async function verifyIdentity() {
  await access(IDENTITY_MANIFEST);
  const mappings = [];
  for (const capability of FRENTE_I_PRESENCE_CAPABILITIES) {
    const engine = engineStateFromPresenceCapability(capability);
    if (!engine) throw new Error(`Capacidad de presencia sin motor: ${capability}`);
    if (!WINDOWS_COMPANION_STATES.includes(engine) || !COMPANION_STATES.includes(engine)) {
      throw new Error(`Estado de motor inexistente para ${capability}: ${engine}`);
    }
    mappings.push({ capability, engine, mapped: PRESENCE_CAPABILITY_TO_ENGINE[capability] });
  }
  if (FRENTE_I_PRESENCE_CAPABILITIES.length !== 9) {
    throw new Error("Frente I exige exactamente 9 capacidades visuales");
  }
  for (const sheet of ["reposo", "escucha", "pensamiento", "respuesta", "regreso"]) {
    await access(path.join(MOTION_DIR, `${sheet}.png`));
  }
  return { ok: true, capabilities: mappings.length, originalIdentity: true };
}

async function verifyMemoryAndPrivacy(home, sealKey) {
  const secret = "secreto-sintetico-runtime-unificado";
  const memory = await openMemory(home, { seal: { key: sealKey } });
  const saved = await memory.remember(secret);
  if (saved.receipt.estado !== "confirmada") {
    await memory.close();
    throw new Error("La memoria unificada no confirmó el recuerdo sintético");
  }
  await memory.close();

  const sealedBytes = await readFile(path.join(home, "memoria.json"));
  if (!isSealed(sealedBytes)) {
    throw new Error("La memoria unificada no quedó cifrada");
  }
  if (sealedBytes.includes(Buffer.from(secret))) {
    throw new Error("El secreto sintético quedó en claro en memoria.json");
  }

  const reopened = await openMemory(home, { seal: { key: sealKey } });
  const purged = await reopened.purgeData(saved.memory.id);
  const remaining = reopened.history(saved.memory.id);
  const stillActive = reopened.list().some((item) => item.id === saved.memory.id);
  await reopened.close();
  if (purged.receipt.estado !== "confirmada" || remaining?.valor !== MEMORY_PURGE_REDACTED || stillActive) {
    throw new Error("La purga verificable de memoria no redactó el recuerdo");
  }

  const privacy = await createPrivacyCoordinator({ home });
  const inventory = await privacy.inventory();
  if (inventory.deletionLevel !== DELETION_LEVEL || inventory.forensicDestruction !== false) {
    throw new Error("El inventario de privacidad no es honesto");
  }
  return {
    ok: true,
    sealed: true,
    purge: MEMORY_PURGE_REDACTED,
    deletionLevel: inventory.deletionLevel,
    forensicDestruction: inventory.forensicDestruction
  };
}

async function verifyLongitudinal(home, sealKey) {
  const profile = await openLongitudinalProfile(home, { seal: { key: sealKey } });
  const conversation = await profile.startConversation({ title: "runtime-unificado" });
  const ingested = await profile.ingestTurn({
    conversationId: conversation.id,
    role: "user",
    content: "Trabajo en Norte Labs como analista."
  });
  const retrieved = profile.retrieve("trabajo Norte Labs");
  await profile.close();
  if (ingested.receipt.estado !== "confirmada" || ingested.extracted.length === 0) {
    throw new Error("El perfil longitudinal no extrajo el turno sintético");
  }
  return { ok: true, extracted: ingested.extracted.length, retrieved: retrieved.entries.length };
}

async function verifyProactivity() {
  const companion = await createProactiveCompanion({
    interventionMode: "suggest",
    timeZone: "UTC",
    quietHours: { start: "22:00", end: "07:00", timeZone: "UTC" }
  });
  await companion.addReminder({
    id: "rem-unificado",
    title: "Revisar runtime unificado",
    dueAt: new Date(Date.now() + 60_000).toISOString()
  });
  const tick = await companion.tick();
  const blocked = await companion.requestAction({ action: "gmail.send", payload: { id: "ext-1" } });
  if (companion.getInterventionMode() !== "suggest") {
    throw new Error("El acompañamiento no conservó el modo suggest");
  }
  if (blocked.executed !== false) {
    throw new Error("El acompañamiento despachó un envío externo");
  }
  return {
    ok: true,
    mode: companion.getInterventionMode(),
    suggestions: tick.suggestions.length,
    externalBlocked: true
  };
}

function verifyVoice() {
  const session = createLocalVoiceConversation({ locale: PRIMARY_VOICE_LOCALE });
  const privacy = session.getPrivacy();
  const multimodal = getExistingMultimodalCapabilities();
  if (privacy.localOnly !== true || privacy.allowCloudAudio !== false) {
    throw new Error("La voz local no está en fail-closed localOnly");
  }
  if (session.isMicrophoneOpen()) {
    throw new Error("El micrófono nació abierto");
  }
  if (multimodal.localOnly !== true) {
    throw new Error("El pipeline multimodal no es localOnly");
  }
  if (!SUPPORTED_VOICE_LOCALES.includes("es-ES") || !SUPPORTED_VOICE_LOCALES.includes("fr-FR") || !SUPPORTED_VOICE_LOCALES.includes("en-US")) {
    throw new Error("Faltan locales de voz ES/FR/EN");
  }
  return {
    ok: true,
    localOnly: true,
    locale: session.getLocale(),
    microphoneOpen: false,
    multimodalLocalOnly: true
  };
}

async function verifyWealthOs(home) {
  const stub = await startWealthOsStubServer();
  try {
    const bridge = await createKortiaFinanceBridge({
      dataDir: home,
      wealthOsUrl: stub.baseUrl,
      wealthOsCredential: stub.token
    });
    const health = await bridge.health();
    if (!health || health.ok === false) {
      throw new Error("El puente WealthOs no respondió en loopback");
    }
    return { ok: true, loopback: stub.baseUrl.startsWith("http://127.0.0.1:"), health };
  } finally {
    await stub.close();
  }
}

async function verifyDeviceSync() {
  assertIsolatedBindHost("127.0.0.1");
  try {
    assertIsolatedBindHost("0.0.0.0");
    throw new Error("El protocolo aceptó un bind público");
  } catch (error) {
    if (!/todas las interfaces|loopback|LAN aislada/i.test(error.message)) throw error;
  }
  const fabric = createIsolatedDeviceFabric();
  const paired = await fabric.pairVerified();
  fabric.acer.put("conversations", {
    id: "conv-unificada",
    payload: { title: "Hilo sintético unificado", turns: 1 }
  });
  await fabric.syncBoth();
  const replicated = fabric.pixel.get("conversations", "conv-unificada");
  if (!paired.sas || !replicated) {
    throw new Error("La continuidad Acer ↔ Pixel no replicó el hilo sintético");
  }
  return { ok: true, protocol: DEVICE_SYNC_PROTOCOL, sas: paired.sas, replicated: true };
}

/**
 * Arranca y verifica todos los subsistemas en un único proceso.
 * El llamador debe invocar close() para liberar bloqueos de escritor.
 */
export async function bootUnifiedRuntime(options = {}) {
  if (!options.home) throw new Error("home obligatorio para el runtime unificado");
  const home = options.home;
  const sealKey = options.sealKey;
  if (!Buffer.isBuffer(sealKey) || sealKey.length !== 32) {
    throw new Error("sealKey de 32 bytes obligatorio para el runtime unificado");
  }

  const capabilities = await listUnifiedCapabilities();
  if (capabilities.activeCount !== UNIFIED_SUBSYSTEMS.length) {
    throw new Error("Faltan subsistemas en el inventario unificado");
  }

  const checks = {
    identidad: await verifyIdentity(),
    memoria_privacidad: await verifyMemoryAndPrivacy(home, sealKey),
    longitudinal: await verifyLongitudinal(home, sealKey),
    proactividad: await verifyProactivity(),
    voz_multimodal: verifyVoice(),
    wealthos: await verifyWealthOs(home),
    device_sync: await verifyDeviceSync()
  };

  return {
    id: UNIFIED_RUNTIME_ID,
    home,
    capabilities,
    checks,
    async listCapabilities() {
      return listUnifiedCapabilities();
    },
    async close() {
      return true;
    }
  };
}
