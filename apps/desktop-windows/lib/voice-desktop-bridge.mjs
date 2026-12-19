import { importKort } from "./kort-runtime-resolver.mjs";

const {
  LOCAL_VOICE_STATE,
  createLocalVoiceConversation,
  createMockLocalSttAdapter,
  createMockLocalTtsAdapter,
  createWindowsLocalSttAdapter,
  createWindowsLocalTtsAdapter,
  resolveLocalVoicePrivacy,
} = await importKort("src/voice/index.mjs");
const { routeVoiceTranscript } = await importKort("src/voice-contract/founder-integration.mjs");
const { bundleFromRows } = await importKort("src/founder-status.mjs");

const FOUNDER_FIXTURE_ROWS = [
  {
    proyecto: "Founder",
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Revisar el estado de autorización en Founder.", []]),
  },
];

function failClosed(message, code) {
  const err = new Error(message);
  err.code = code;
  throw err;
}

/**
 * Puente de voz local push-to-talk para el shell Electron.
 * Producción: backend `src/voice/` (Windows local o mocks solo si `useMocks: true`).
 * Fail-closed: `localOnly: true`, sin nube y sin escucha permanente.
 */
export function createVoiceDesktopBridge(options = {}) {
  const useMocks = options.useMocks === true;
  const privacy = resolveLocalVoicePrivacy({
    localOnly: true,
    allowCloudAudio: false,
    ...options.privacy,
  });
  if (privacy.localOnly !== true) {
    failClosed("La voz de escritorio exige localOnly=true (fail-closed)", "VOICE_LOCAL_ONLY_REQUIRED");
  }

  const locale = options.locale ?? "es-ES";
  const stt =
    options.stt ??
    (useMocks
      ? createMockLocalSttAdapter({ locale })
      : createWindowsLocalSttAdapter({ locale, ...options.windowsStt }));
  const tts =
    options.tts ??
    (useMocks
      ? createMockLocalTtsAdapter({ locale, holdMs: options.ttsHoldMs })
      : createWindowsLocalTtsAdapter({ locale, ...options.windowsTts }));

  if (stt.localOnly !== true || tts.localOnly !== true) {
    failClosed("STT/TTS de escritorio deben ser localOnly=true", "VOICE_ADAPTER_NOT_LOCAL");
  }

  const session = createLocalVoiceConversation({ stt, tts, privacy, locale });
  const founderStatus = options.founderStatus ?? bundleFromRows(FOUNDER_FIXTURE_ROWS);
  let lastMic = { micActive: false, state: session.getState(), reason: "init" };

  function emitMic(reason) {
    lastMic = {
      micActive: session.isMicrophoneOpen() === true,
      state: session.getState(),
      reason,
      localOnly: true,
    };
    return lastMic;
  }

  return {
    session,
    backend: useMocks ? "mock-ci" : "windows-local",
    localOnly: true,
    getMicStatus() {
      return emitMic(lastMic.reason);
    },
    pushToTalkStart() {
      if (session.getState() === LOCAL_VOICE_STATE.SPEAKING) {
        const ok = session.bargeIn({ resume: "listening" });
        emitMic("barge_in");
        return ok;
      }
      const ok = session.pushToTalkStart();
      emitMic(ok ? "ptt_start" : "ptt_start_failed");
      return ok;
    },
    pushToTalkCancel() {
      const ok = session.pushToTalkCancel();
      emitMic("ptt_cancel");
      return ok;
    },
    pushToTalkEnd(audioChunk) {
      const ok = session.pushToTalkEnd(audioChunk);
      emitMic("ptt_end");
      return { ok, state: session.getState(), micActive: session.isMicrophoneOpen() };
    },
    bargeIn(opts = {}) {
      const ok = session.bargeIn(opts);
      emitMic("barge_in");
      return {
        ok,
        state: session.getState(),
        micActive: session.isMicrophoneOpen(),
        interrupted: ok,
      };
    },
    async speak(text) {
      const spoken = await session.speak(text);
      emitMic("speak");
      return spoken;
    },
    reset() {
      session.reset();
      return emitMic("reset");
    },
    async completeUtterance(audioChunk, completeOpts = {}) {
      const alreadyListening = completeOpts.alreadyListening === true;
      if (!alreadyListening && !session.pushToTalkStart()) {
        emitMic("ptt_start_failed");
        return { ok: false, reason: "ptt_start_failed", micActive: false };
      }
      if (alreadyListening && session.getState() !== LOCAL_VOICE_STATE.LISTENING) {
        if (!session.pushToTalkStart()) {
          emitMic("ptt_not_active");
          return { ok: false, reason: "ptt_not_active", micActive: session.isMicrophoneOpen() };
        }
      }
      session.pushToTalkEnd(audioChunk);
      emitMic("ptt_end");
      let text;
      try {
        text = await session.transcribe();
      } catch (error) {
        session.reset();
        emitMic("transcribe_failed");
        return {
          ok: false,
          reason: "transcribe_failed",
          error: error?.message ?? String(error),
          micActive: false,
        };
      }
      if (!text) {
        session.reset();
        emitMic("empty_transcript");
        return { ok: false, reason: "empty_transcript", micActive: false };
      }
      const routed = routeVoiceTranscript(text, founderStatus);
      const replyText = routed?.text ?? text;
      let spoken = null;
      if (completeOpts.speak !== false) {
        try {
          spoken = await session.speak(replyText);
        } catch (error) {
          session.reset();
          emitMic("speak_failed");
          return {
            ok: true,
            text,
            routed,
            voiceState: session.getState(),
            micActive: false,
            spoken: null,
            speakError: error?.message ?? String(error),
          };
        }
      } else if (session.getState() === LOCAL_VOICE_STATE.THINKING) {
        session.reset();
      }
      emitMic("utterance_done");
      return {
        ok: true,
        text,
        routed,
        spoken,
        voiceState: session.getState(),
        micActive: session.isMicrophoneOpen(),
        localOnly: true,
      };
    },
  };
}

export { LOCAL_VOICE_STATE };
