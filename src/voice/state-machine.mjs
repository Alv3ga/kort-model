import {
  LOCAL_VOICE_STATE,
  LOCAL_VOICE_TRANSITIONS
} from "./constants.mjs";
import { assertLocalSttAdapter, assertLocalTtsAdapter, createMockLocalSttAdapter, createMockLocalTtsAdapter } from "./adapters.mjs";
import { resolveVoiceLocale } from "./languages.mjs";
import { createMicrophoneGate } from "./microphone-gate.mjs";
import { forbidExternalAudioTransmission, resolveLocalVoicePrivacy } from "./privacy.mjs";

function canTransition(from, to) {
  return (LOCAL_VOICE_TRANSITIONS[from] ?? []).includes(to);
}

function toBytes(audioChunk) {
  if (audioChunk instanceof Uint8Array) return audioChunk;
  if (audioChunk == null) return new Uint8Array(0);
  return new Uint8Array(audioChunk);
}

/**
 * Conversación local por voz: idle → listening (PTT) → thinking → speaking,
 * con barge_in que corta la reproducción y vuelve a escucha o reposo.
 */
export function createLocalVoiceConversation(options = {}) {
  const privacy = resolveLocalVoicePrivacy(options.privacy);
  const locale = resolveVoiceLocale(options.locale);
  const stt = options.stt ?? createMockLocalSttAdapter({ locale });
  const tts = options.tts ?? createMockLocalTtsAdapter({ locale });
  assertLocalSttAdapter(stt);
  assertLocalTtsAdapter(tts);

  const mic = createMicrophoneGate();
  let state = LOCAL_VOICE_STATE.IDLE;
  /** @type {Uint8Array | null} */
  let lastAudio = null;
  let lastTranscript = "";
  let lastReply = "";
  let speakAbort = null;
  const listeners = new Set();

  function emit(event) {
    for (const fn of listeners) fn(event);
  }

  function closeMic() {
    mic.close();
  }

  function transition(to, meta = {}) {
    if (!canTransition(state, to)) {
      closeMic();
      emit({ type: "error", state, reason: `transición ilegal ${state}→${to}`, ...meta });
      return false;
    }
    state = to;
    if (state !== LOCAL_VOICE_STATE.LISTENING) closeMic();
    emit({ type: "state", state, microphoneOpen: mic.isOpen(), ...meta });
    return true;
  }

  function stopPlayback() {
    speakAbort?.abort();
    speakAbort = null;
    tts.stop?.();
  }

  return {
    getState() {
      return state;
    },
    getPrivacy() {
      return { ...privacy };
    },
    getLocale() {
      return locale;
    },
    isMicrophoneOpen() {
      return mic.isOpen();
    },
    canCaptureAudio() {
      return state === LOCAL_VOICE_STATE.LISTENING && mic.isOpen() && privacy.backgroundRecording === false;
    },
    onEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    transmitAudioExternally() {
      forbidExternalAudioTransmission();
    },
    captureLocalAudio(audioChunk) {
      if (!this.canCaptureAudio()) {
        const err = new Error("Captura denegada: el micrófono solo está activo en listening");
        err.code = "VOICE_CAPTURE_DENIED";
        throw err;
      }
      mic.assertOpen();
      lastAudio = toBytes(audioChunk);
      return lastAudio.byteLength;
    },
    pushToTalkStart() {
      if (state === LOCAL_VOICE_STATE.SPEAKING) {
        return this.bargeIn({ resume: "listening" });
      }
      if (state === LOCAL_VOICE_STATE.LISTENING) return true;
      if (!transition(LOCAL_VOICE_STATE.LISTENING, { event: "ptt_start" })) return false;
      mic.openForPushToTalk();
      emit({ type: "microphone", open: true, state });
      return true;
    },
    pushToTalkCancel() {
      if (state !== LOCAL_VOICE_STATE.LISTENING) return false;
      lastAudio = null;
      closeMic();
      return transition(LOCAL_VOICE_STATE.IDLE, { event: "ptt_cancel" });
    },
    pushToTalkEnd(audioChunk) {
      if (state !== LOCAL_VOICE_STATE.LISTENING) return false;
      if (audioChunk !== undefined) lastAudio = toBytes(audioChunk);
      closeMic();
      return transition(LOCAL_VOICE_STATE.THINKING, { event: "ptt_end" });
    },
    async transcribe() {
      if (state !== LOCAL_VOICE_STATE.THINKING) {
        const err = new Error("STT solo corre en thinking, con el micrófono ya cerrado");
        err.code = "VOICE_STT_WRONG_STATE";
        throw err;
      }
      closeMic();
      const audio = lastAudio ?? new Uint8Array(0);
      const result = await stt.transcribe(audio, { locale });
      lastTranscript = result?.text ?? "";
      if (privacy.ephemeralRetentionMs === 0) lastAudio = null;
      emit({ type: "transcript", text: lastTranscript, locale });
      return lastTranscript;
    },
    async speak(text) {
      if (state === LOCAL_VOICE_STATE.THINKING) {
        if (!transition(LOCAL_VOICE_STATE.SPEAKING, { event: "think_done" })) return null;
      } else if (state !== LOCAL_VOICE_STATE.SPEAKING) {
        return null;
      }
      closeMic();
      lastReply = String(text ?? "");
      speakAbort = new AbortController();
      try {
        const result = await tts.synthesize(lastReply, { locale, signal: speakAbort.signal });
        if (result?.interrupted || speakAbort.signal.aborted) {
          return { ...result, interrupted: true };
        }
        if (state === LOCAL_VOICE_STATE.SPEAKING) {
          transition(LOCAL_VOICE_STATE.IDLE, { event: "speak_done" });
        }
        return result;
      } catch (error) {
        if (error?.code === "VOICE_TTS_INTERRUPTED") {
          return { audio: new Uint8Array(0), durationMs: 0, interrupted: true };
        }
        throw error;
      } finally {
        speakAbort = null;
      }
    },
    /**
     * Interrupción inmediata: corta TTS y vuelve a listening o idle.
     * @param {{ resume?: 'listening' | 'idle' }} [opts]
     */
    bargeIn(opts = {}) {
      const resume = opts.resume === "listening" ? "listening" : "idle";
      if (state !== LOCAL_VOICE_STATE.SPEAKING && state !== LOCAL_VOICE_STATE.THINKING) {
        return false;
      }
      stopPlayback();
      closeMic();
      if (state === LOCAL_VOICE_STATE.THINKING) {
        state = LOCAL_VOICE_STATE.IDLE;
      }
      if (resume === "listening") {
        if (state === LOCAL_VOICE_STATE.SPEAKING) {
          if (!transition(LOCAL_VOICE_STATE.LISTENING, { event: "barge_in" })) return false;
        } else {
          if (!transition(LOCAL_VOICE_STATE.LISTENING, { event: "barge_in" })) {
            state = LOCAL_VOICE_STATE.LISTENING;
          }
        }
        mic.openForPushToTalk();
        emit({ type: "barge_in", resume, state, microphoneOpen: true });
        return true;
      }
      if (state === LOCAL_VOICE_STATE.SPEAKING) {
        transition(LOCAL_VOICE_STATE.IDLE, { event: "barge_in" });
      } else {
        emit({ type: "state", state, microphoneOpen: false, event: "barge_in" });
      }
      emit({ type: "barge_in", resume: "idle", state, microphoneOpen: false });
      return true;
    },
    async runTurn(audioChunk, turnOpts = {}) {
      if (!this.pushToTalkStart()) return { ok: false, reason: "ptt_start_failed" };
      this.captureLocalAudio(audioChunk);
      if (!this.pushToTalkEnd()) return { ok: false, reason: "ptt_end_failed" };
      const transcript = await this.transcribe();
      const think = typeof turnOpts.think === "function"
        ? turnOpts.think
        : async (text) => text;
      const reply = await think(transcript, { locale, multimodal: turnOpts.multimodal ?? null });
      lastReply = String(reply ?? "");
      const spoken = turnOpts.speak === false ? null : await this.speak(lastReply);
      return {
        ok: true,
        transcript,
        reply: lastReply,
        spoken,
        state: this.getState(),
        locale
      };
    },
    reset() {
      stopPlayback();
      closeMic();
      state = LOCAL_VOICE_STATE.IDLE;
      lastAudio = null;
      lastTranscript = "";
      lastReply = "";
      emit({ type: "reset", state, microphoneOpen: false });
    },
    getLastTranscript() {
      return lastTranscript;
    },
    getLastReply() {
      return lastReply;
    }
  };
}
