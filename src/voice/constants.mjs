/** @typedef {'idle' | 'listening' | 'thinking' | 'speaking'} LocalVoiceState */

export const LOCAL_VOICE_STATE = /** @type {const} */ ({
  IDLE: "idle",
  LISTENING: "listening",
  THINKING: "thinking",
  SPEAKING: "speaking"
});

export const LOCAL_VOICE_STATES = /** @type {const} */ ([
  LOCAL_VOICE_STATE.IDLE,
  LOCAL_VOICE_STATE.LISTENING,
  LOCAL_VOICE_STATE.THINKING,
  LOCAL_VOICE_STATE.SPEAKING
]);

export const LOCAL_VOICE_EVENT = /** @type {const} */ ({
  PTT_START: "ptt_start",
  PTT_END: "ptt_end",
  PTT_CANCEL: "ptt_cancel",
  THINK_DONE: "think_done",
  SPEAK_DONE: "speak_done",
  BARGE_IN: "barge_in",
  RESET: "reset"
});

/**
 * Política fail-closed: el audio no sale del equipo, el micrófono nace apagado
 * y no hay grabación en segundo plano.
 */
export const DEFAULT_LOCAL_VOICE_PRIVACY = Object.freeze({
  localOnly: true,
  allowCloudAudio: false,
  transmitAudioExternally: false,
  pushToTalkOnly: true,
  backgroundRecording: false,
  microphoneDefault: "off",
  ephemeralRetentionMs: 0
});

/** Transiciones permitidas. barge_in se resuelve en la máquina, no como estado. */
export const LOCAL_VOICE_TRANSITIONS = Object.freeze({
  [LOCAL_VOICE_STATE.IDLE]: [LOCAL_VOICE_STATE.LISTENING],
  [LOCAL_VOICE_STATE.LISTENING]: [LOCAL_VOICE_STATE.THINKING, LOCAL_VOICE_STATE.IDLE],
  [LOCAL_VOICE_STATE.THINKING]: [LOCAL_VOICE_STATE.SPEAKING, LOCAL_VOICE_STATE.IDLE],
  [LOCAL_VOICE_STATE.SPEAKING]: [
    LOCAL_VOICE_STATE.IDLE,
    LOCAL_VOICE_STATE.LISTENING
  ]
});

export const PRIMARY_VOICE_LOCALE = "es-ES";
export const ADDITIONAL_VOICE_LOCALES = Object.freeze(["fr-FR", "en-US"]);
export const SUPPORTED_VOICE_LOCALES = Object.freeze([
  PRIMARY_VOICE_LOCALE,
  ...ADDITIONAL_VOICE_LOCALES
]);
