/**
 * Acciones reales que mueven los 10 estados de DESIGN_SYSTEM v0.1.
 * Cada transición exige una señal real de voz, UIA, permiso, STOP, error o recuperación.
 */
import {
  createDefaultKortStateMachine,
  DESIGN_SYSTEM_STATES
} from "./kort-identity/state-event-contract.mjs";
import {
  LOCAL_VOICE_STATE,
  createLocalVoiceConversation,
  createMockLocalSttAdapter,
  createMockLocalTtsAdapter
} from "./voice/index.mjs";
import { createUiaReader } from "./desktop-guide/uia-reader.mjs";
import { createGuideStopController } from "./desktop-guide/stop-controller.mjs";
import { computeOverlayAnnotation } from "./desktop-guide/overlay-geometry.mjs";

function createMemoryGuideOverlay() {
  let current = null;
  return {
    show(input = {}) {
      current = computeOverlayAnnotation(input);
      return current;
    },
    clear() {
      current = null;
      return { cleared: true, annotation: null };
    },
    getAnnotation() {
      return current;
    },
    destroy() {
      current = null;
    }
  };
}

export const RUNTIME_STATE_ACTIONS = Object.freeze([
  "salida_casa",
  "permiso_pendiente",
  "permiso_concedido",
  "voz_ptt",
  "voz_pensar",
  "voz_hablar",
  "conversar",
  "revelacion",
  "uia_guia",
  "barge_in",
  "stop",
  "error",
  "recuperacion",
  "regreso",
  "silencio"
]);

function mockAudio(utteranceId = "utt-hola") {
  return new TextEncoder().encode(`kort-mock:${utteranceId}`);
}

function detectRuntimeProvenance(options, voice, reader) {
  if (options.signalProvenance) {
    return {
      origin: options.origin ?? "runtime_local",
      signalProvenance: options.signalProvenance
    };
  }
  const voiceMock = options.voice == null || voice?.stt?.kind === "mock" || voice?.kind === "mock";
  const readerMode = reader?.mode ?? options.uiaMode ?? "fixture";
  const synthetic = options.synthetic === true || process.env.KORT_DATA_MODE === "synthetic";
  if (voiceMock || readerMode === "fixture" || synthetic || options.nativeUia !== true) {
    return { origin: "runtime_simulado", signalProvenance: "simulado" };
  }
  return { origin: "runtime_local", signalProvenance: "real" };
}

export function createKortRuntimeActions(options = {}) {
  const locale = options.locale ?? "es-ES";
  const voice = options.voice ?? createLocalVoiceConversation({
    locale,
    stt: createMockLocalSttAdapter({ locale }),
    tts: createMockLocalTtsAdapter({ locale, holdMs: options.ttsHoldMs ?? 4_000 }),
    privacy: { localOnly: true, allowCloudAudio: false }
  });
  const reader = options.reader ?? createUiaReader({
    mode: options.uiaMode ?? (process.platform === "win32" && options.nativeUia === true ? "native" : "fixture")
  });
  const provenanceDefaults = detectRuntimeProvenance(options, voice, reader);
  const machine = options.machine ?? createDefaultKortStateMachine({
    reducedMotion: options.reducedMotion === true,
    noMolestar: options.noMolestar === true,
    origin: provenanceDefaults.origin,
    signalProvenance: provenanceDefaults.signalProvenance
  });
  const overlay = options.overlay ?? createMemoryGuideOverlay();
  const stopController = options.stopController ?? createGuideStopController({ overlay });
  let pendingPermission = null;
  let lastError = null;
  let speakingTask = null;

  function apply(signal) {
    if (!signal || typeof signal !== "object") {
      throw new Error("Falta la señal de estado");
    }
    if (!signal.sourceEvent && !signal.origin) {
      throw new Error("Falta origin o sourceEvent explícito");
    }
    return machine.applySignal({
      canInterrupt: true,
      origin: signal.origin ?? provenanceDefaults.origin,
      signalProvenance: signal.signalProvenance ?? provenanceDefaults.signalProvenance,
      ...signal,
      realSignal: undefined
    });
  }

  function snapshot() {
    return {
      ...machine.snapshot(),
      pendingPermission,
      lastError,
      micActive: voice.isMicrophoneOpen() === true,
      voiceState: voice.getState(),
      overlayActive: overlay.getAnnotation() != null
    };
  }

  async function waitUntilSpeaking(timeoutMs = 500) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (voice.getState() === LOCAL_VOICE_STATE.SPEAKING) return true;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return voice.getState() === LOCAL_VOICE_STATE.SPEAKING;
  }

  async function ensureSpeaking() {
    if (voice.getState() === LOCAL_VOICE_STATE.SPEAKING) return;
    if (voice.getState() === LOCAL_VOICE_STATE.IDLE) {
      voice.pushToTalkStart();
      voice.pushToTalkEnd(mockAudio());
      await voice.transcribe();
    }
    if (voice.getState() === LOCAL_VOICE_STATE.THINKING) {
      speakingTask = voice.speak("respuesta sintética de Kort").catch(() => null);
      await waitUntilSpeaking();
    }
  }

  function stopIsLatched() {
    const snap = machine.snapshot();
    return snap.state === "silencio" && snap.canInterrupt === false;
  }

  function assertActionAllowedAfterStop(name) {
    if (!stopIsLatched()) return;
    if (name === "stop" || name === "silencio" || name === "recuperacion" || name === "voz_ptt") return;
    const error = new Error("STOP activo: la acción tardía no reanima a Kort");
    error.status = 409;
    error.code = "STOP_ACTIVE";
    throw error;
  }

  async function runAction(accion, payload = {}) {
    const name = String(accion ?? "").trim();
    if (!RUNTIME_STATE_ACTIONS.includes(name)) {
      const error = new Error("Acción de estado no reconocida");
      error.status = 400;
      throw error;
    }
    assertActionAllowedAfterStop(name);

    switch (name) {
      case "salida_casa": {
        apply({
          state: "salida_casa",
          sourceEvent: "desktop_leave_house",
          reason: "salida_casita",
          priority: "reposo"
        });
        return { ok: true, accion: name, estado: snapshot() };
      }
      case "permiso_pendiente": {
        pendingPermission = {
          id: String(payload.permisoId ?? "permiso-sintetico"),
          accion: String(payload.accionHumana ?? "uia.invoke"),
          at: new Date().toISOString()
        };
        apply({
          state: "atencion",
          sourceEvent: "permission_pending",
          reason: "permiso_pendiente",
          priority: "permiso",
          force: true
        });
        return { ok: true, accion: name, pendingPermission, estado: snapshot() };
      }
      case "permiso_concedido": {
        if (!pendingPermission) {
          const error = new Error("No hay permiso pendiente");
          error.status = 409;
          throw error;
        }
        pendingPermission = { ...pendingPermission, grantedAt: new Date().toISOString() };
        apply({
          state: "ejecucion",
          sourceEvent: "permission_granted",
          reason: "autorizacion_humana_explicita",
          priority: "ejecucion"
        });
        pendingPermission = null;
        return { ok: true, accion: name, estado: snapshot() };
      }
      case "voz_ptt": {
        const started = voice.pushToTalkStart();
        if (!started || voice.isMicrophoneOpen() !== true) {
          const error = new Error("No se pudo abrir el micrófono local");
          error.status = 409;
          throw error;
        }
        apply({
          state: "escucha",
          sourceEvent: "mic_open",
          reason: "ptt_local",
          priority: "escucha",
          force: true
        });
        return { ok: true, accion: name, micActive: true, estado: snapshot() };
      }
      case "voz_pensar": {
        if (voice.getState() !== LOCAL_VOICE_STATE.LISTENING) {
          voice.pushToTalkStart();
        }
        voice.pushToTalkEnd(payload.audio ?? mockAudio(payload.utteranceId));
        const text = await voice.transcribe();
        apply({
          state: "pensamiento",
          sourceEvent: "stt_local",
          reason: "transcripcion_local",
          priority: "ejecucion"
        });
        return { ok: true, accion: name, texto: text, micActive: false, estado: snapshot() };
      }
      case "voz_hablar": {
        await ensureSpeaking();
        apply({
          state: "conversacion",
          sourceEvent: "tts_local",
          reason: "respuesta_hablada",
          priority: "conversacion"
        });
        return {
          ok: true,
          accion: name,
          voiceState: voice.getState(),
          estado: snapshot()
        };
      }
      case "conversar": {
        apply({
          state: "pensamiento",
          sourceEvent: payload.sourceEvent ?? "http_conversar_start",
          reason: "turno_en_curso",
          priority: "ejecucion",
          force: true
        });
        apply({
          state: "conversacion",
          sourceEvent: payload.sourceEventDone ?? "http_conversar",
          reason: "turno_conversacional",
          priority: "conversacion",
          force: true
        });
        return { ok: true, accion: name, estado: snapshot() };
      }
      case "revelacion": {
        apply({
          state: "revelacion",
          sourceEvent: payload.sourceEvent ?? "result_ready",
          reason: "resultado_visible",
          priority: "conversacion",
          force: true
        });
        return { ok: true, accion: name, estado: snapshot() };
      }
      case "uia_guia": {
        const tree = await reader.readTree();
        const target = tree.nodes.find((node) => node.automationId) ?? tree.nodes[0];
        const annotation = overlay.show({
          boundingRectangle: target.boundingRectangle,
          dpiScale: tree.dpiScale,
          label: "guia-uia"
        });
        apply({
          state: "ejecucion",
          sourceEvent: "uia_guide_read",
          reason: "guia_uia_solo_lectura",
          priority: "ejecucion",
          force: true
        });
        return {
          ok: true,
          accion: name,
          nodes: tree.nodes.length,
          overlay: { color: annotation.color, clickThrough: annotation.clickThrough },
          estado: snapshot()
        };
      }
      case "barge_in": {
        await ensureSpeaking();
        const interrupted = voice.bargeIn({ resume: "listening" });
        apply({
          state: "escucha",
          sourceEvent: "barge_in",
          reason: "interrupcion_voz",
          priority: "escucha",
          force: true
        });
        return {
          ok: interrupted === true,
          accion: name,
          micActive: voice.isMicrophoneOpen() === true,
          estado: snapshot()
        };
      }
      case "stop": {
        const stopped = stopController.signalStop(payload.reason ?? "STOP");
        voice.bargeIn({ resume: "idle" });
        voice.reset();
        overlay.clear("STOP");
        pendingPermission = null;
        apply({
          stop: true,
          priority: "STOP",
          state: "silencio",
          sourceEvent: payload.sourceEvent ?? "stop_button",
          reason: payload.reason ?? "parada_inmediata",
          canInterrupt: false
        });
        return { ok: true, accion: name, stop: stopped, estado: snapshot() };
      }
      case "error": {
        lastError = {
          message: String(payload.message ?? "error_sintetico_recuperable"),
          at: new Date().toISOString()
        };
        apply({
          state: "pensamiento",
          sourceEvent: "runtime_error",
          reason: lastError.message,
          priority: "ejecucion",
          force: true
        });
        return { ok: true, accion: name, lastError, estado: snapshot() };
      }
      case "recuperacion": {
        lastError = null;
        stopController.reset();
        voice.reset();
        overlay.clear("recovery");
        apply({
          state: "reposo",
          sourceEvent: "recovery",
          reason: "recuperacion_local",
          priority: "reposo",
          force: true
        });
        return { ok: true, accion: name, estado: snapshot() };
      }
      case "regreso": {
        apply({
          state: "regreso",
          sourceEvent: "desktop_return_home",
          reason: "regreso_casita",
          priority: "reposo",
          force: true
        });
        return { ok: true, accion: name, estado: snapshot() };
      }
      case "silencio": {
        voice.reset();
        overlay.clear("silencio");
        apply({
          state: "silencio",
          stop: true,
          priority: "STOP",
          sourceEvent: payload.sourceEvent ?? "user_silence",
          reason: "silencio_explicito",
          canInterrupt: false
        });
        return { ok: true, accion: name, estado: snapshot() };
      }
      default: {
        const exhaustive = name;
        throw new Error("Acción no manejada: " + exhaustive);
      }
    }
  }

  return {
    machine,
    voice,
    reader,
    overlay,
    stopController,
    snapshot,
    subscribe: (listener) => machine.subscribe(listener),
    applySignal: (signal) => machine.applySignal(signal),
    runAction,
    canonicalStates: DESIGN_SYSTEM_STATES
  };
}
