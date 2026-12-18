import { importKort } from "./kort-runtime-resolver.mjs";

const {
  createMockLocalSttAdapter,
  createMockLocalTtsAdapter,
  createVoiceSession,
  routeVoiceTranscript,
  VOICE_STATE,
} = await importKort("src/voice-contract/index.mjs");
const { bundleFromRows } = await importKort("src/founder-status.mjs");

const FOUNDER_FIXTURE_ROWS = [
  {
    proyecto: "Founder",
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Revisar el estado de autorización en Founder.", []]),
  },
];

/**
 * Puente de voz local push-to-talk para el shell Electron (sin micrófono permanente).
 */
export function createVoiceDesktopBridge(options = {}) {
  const useMocks = options.useMocks !== false;
  const stt = options.stt ?? (useMocks ? createMockLocalSttAdapter() : null);
  const tts = options.tts ?? (useMocks ? createMockLocalTtsAdapter() : null);
  const session = createVoiceSession({ stt, tts, privacy: { pushToTalkOnly: true, allowCloudAudio: false, ...options.privacy } });
  const founderStatus = options.founderStatus ?? bundleFromRows(FOUNDER_FIXTURE_ROWS);

  return {
    session,
    pushToTalkStart() {
      return session.pushToTalkStart();
    },
    pushToTalkEnd(audioChunk) {
      const ok = session.pushToTalkEnd(audioChunk);
      return { ok, state: session.getState() };
    },
    async completeUtterance(audioChunk, options = {}) {
      const alreadyListening = options.alreadyListening === true;
      if (!alreadyListening && !session.pushToTalkStart()) return { ok: false, reason: "ptt_start_failed" };
      if (alreadyListening && session.getState() !== VOICE_STATE.LISTENING) {
        if (!session.pushToTalkStart()) return { ok: false, reason: "ptt_not_active" };
      }
      session.pushToTalkEnd(audioChunk);
      const text = await session.transcribe();
      if (!text) return { ok: false, reason: "transcribe_failed" };
      const routed = routeVoiceTranscript(text, founderStatus);
      return { ok: true, text, routed, voiceState: session.getState() };
    },
  };
}