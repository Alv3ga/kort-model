import {
  DEFAULT_VOICE_PRIVACY,
  VOICE_STATE,
  VOICE_TRANSITIONS
} from "./constants.mjs";
import { assertLocalSttAdapter, assertLocalTtsAdapter } from "./adapters.mjs";

function canTransition(from, to) {
  const allowed = VOICE_TRANSITIONS[from] ?? [];
  return allowed.includes(to);
}

/**
 * Sesión de voz con políticas locales y confirmación humana para efectos externos.
 */
export function createVoiceSession(options = {}) {
  const privacy = { ...DEFAULT_VOICE_PRIVACY, ...options.privacy };
  const stt = options.stt;
  const tts = options.tts;
  if (stt) assertLocalSttAdapter(stt);
  if (tts) assertLocalTtsAdapter(tts);

  let state = VOICE_STATE.IDLE;
  /** @type {Uint8Array | null} */
  let lastAudio = null;
  let lastTranscript = "";
  let pendingExternalAction = null;
  let humanConfirmed = false;
  const listeners = new Set();

  function emit(event) {
    for (const fn of listeners) fn(event);
  }

  function transition(to, meta = {}) {
    if (!canTransition(state, to)) {
      state = VOICE_STATE.ERROR;
      emit({ type: "error", state, reason: `transición ilegal ${state}→${to}`, ...meta });
      return false;
    }
    state = to;
    emit({ type: "state", state, ...meta });
    return true;
  }

  return {
    getState() {
      return state;
    },
    getPrivacy() {
      return { ...privacy };
    },
    onEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    mute() {
      return transition(VOICE_STATE.MUTED);
    },
    unmute() {
      if (state !== VOICE_STATE.MUTED) return false;
      return transition(VOICE_STATE.IDLE);
    },
    reset() {
      state = VOICE_STATE.IDLE;
      lastAudio = null;
      lastTranscript = "";
      pendingExternalAction = null;
      humanConfirmed = false;
      emit({ type: "reset", state });
    },
    /** Push-to-talk: comienza captura local. */
    pushToTalkStart() {
      if (privacy.pushToTalkOnly && state === VOICE_STATE.MUTED) return false;
      if (privacy.allowCloudAudio) {
        state = VOICE_STATE.ERROR;
        emit({ type: "error", state, reason: "exfiltración de audio a nube prohibida" });
        return false;
      }
      return transition(VOICE_STATE.LISTENING);
    },
    pushToTalkEnd(audioChunk) {
      if (state !== VOICE_STATE.LISTENING) return false;
      lastAudio = audioChunk instanceof Uint8Array ? audioChunk : new Uint8Array(audioChunk ?? []);
      if (!transition(VOICE_STATE.TRANSCRIBING)) return false;
      return true;
    },
    async transcribe() {
      if (state !== VOICE_STATE.TRANSCRIBING || !stt) {
        transition(VOICE_STATE.ERROR, { reason: "stt no disponible" });
        return null;
      }
      const { text } = await stt.transcribe(lastAudio ?? new Uint8Array(0));
      lastTranscript = text;
      if (privacy.ephemeralRetentionMs === 0) {
        lastAudio = null;
      }
      transition(VOICE_STATE.THINKING, { transcript: text });
      return text;
    },
    /**
     * Registra una acción con efecto externo; no se despacha sin confirmación humana.
     */
    proposeExternalAction(action) {
      pendingExternalAction = { ...action, requiresHumanAuthorization: true };
      humanConfirmed = false;
      return pendingExternalAction;
    },
    confirmExternalAction() {
      if (!pendingExternalAction) return { ok: false, reason: "sin acción pendiente" };
      humanConfirmed = true;
      return { ok: true, action: pendingExternalAction, dispatched: false };
    },
    canDispatchExternal() {
      return Boolean(pendingExternalAction && humanConfirmed && privacy.requireHumanConfirmForExternalEffects);
    },
    async speak(text) {
      if (!tts) {
        transition(VOICE_STATE.ERROR, { reason: "tts no disponible" });
        return null;
      }
      if (!transition(VOICE_STATE.SPEAKING)) return null;
      const result = await tts.synthesize(text);
      transition(VOICE_STATE.IDLE);
      return result;
    },
    getLastTranscript() {
      return lastTranscript;
    }
  };
}