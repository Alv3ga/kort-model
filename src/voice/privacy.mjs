import { DEFAULT_LOCAL_VOICE_PRIVACY } from "./constants.mjs";

const EXTERNAL_HINT =
  /\b(https?:\/\/|openai|azure|google|amazon|deepgram|assemblyai|elevenlabs|cloud)\b/i;

function fail(message, code) {
  const err = new Error(message);
  err.code = code;
  throw err;
}

/**
 * Fusiona la política y rechaza cualquier intento de abrir audio hacia fuera.
 */
export function resolveLocalVoicePrivacy(overrides = {}) {
  const privacy = { ...DEFAULT_LOCAL_VOICE_PRIVACY, ...overrides };
  if (privacy.localOnly !== true) {
    fail("La voz local exige localOnly=true (fail-closed)", "VOICE_LOCAL_ONLY_REQUIRED");
  }
  if (privacy.allowCloudAudio === true || privacy.transmitAudioExternally === true) {
    fail("Transmisión de audio a servicios externos prohibida (fail-closed)", "VOICE_CLOUD_AUDIO_FORBIDDEN");
  }
  if (privacy.backgroundRecording === true) {
    fail("Grabación en segundo plano prohibida (fail-closed)", "VOICE_BACKGROUND_RECORDING_FORBIDDEN");
  }
  if (privacy.pushToTalkOnly !== true) {
    fail("La captura de voz exige push-to-talk (fail-closed)", "VOICE_PTT_REQUIRED");
  }
  if (privacy.microphoneDefault !== "off") {
    fail("El micrófono debe nacer apagado (fail-closed)", "VOICE_MIC_DEFAULT_OFF");
  }
  return Object.freeze({ ...privacy, localOnly: true, allowCloudAudio: false, transmitAudioExternally: false });
}

export function assertLocalOnlyAdapter(adapter, kind) {
  if (!adapter || typeof adapter !== "object") {
    fail(`${kind} inválido`, "VOICE_ADAPTER_INVALID");
  }
  if (adapter.localOnly !== true) {
    fail(`${kind} debe ser localOnly=true`, "VOICE_ADAPTER_NOT_LOCAL");
  }
  if (adapter.allowCloudAudio === true || adapter.transmitAudioExternally === true) {
    fail(`${kind} no puede transmitir audio fuera del equipo`, "VOICE_CLOUD_AUDIO_FORBIDDEN");
  }
  const serialized = `${adapter.id ?? ""} ${adapter.endpoint ?? ""} ${adapter.provider ?? ""}`;
  if (EXTERNAL_HINT.test(serialized) && !/127\.0\.0\.1|localhost|mock|windows-local|whisper|piper|sapi|onecore/i.test(serialized)) {
    fail(`${kind} declara un destino externo`, "VOICE_CLOUD_AUDIO_FORBIDDEN");
  }
}

/**
 * Prohibición estructural: ninguna ruta de este contrato envía audio fuera.
 */
export function forbidExternalAudioTransmission() {
  fail("Transmisión de audio a servicios externos prohibida (fail-closed)", "VOICE_CLOUD_AUDIO_FORBIDDEN");
}

export function isLoopbackOrLocalPath(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  const text = value.trim();
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      return url.hostname === "127.0.0.1" || url.hostname === "localhost";
    } catch {
      return false;
    }
  }
  return !EXTERNAL_HINT.test(text);
}
