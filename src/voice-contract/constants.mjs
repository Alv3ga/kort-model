/** @typedef {'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'muted' | 'error'} VoiceState */

export const VOICE_STATE = /** @type {const} */ ({
  IDLE: "idle",
  LISTENING: "listening",
  TRANSCRIBING: "transcribing",
  THINKING: "thinking",
  SPEAKING: "speaking",
  MUTED: "muted",
  ERROR: "error"
});

export const VOICE_STATES = /** @type {const} */ ([
  VOICE_STATE.IDLE,
  VOICE_STATE.LISTENING,
  VOICE_STATE.TRANSCRIBING,
  VOICE_STATE.THINKING,
  VOICE_STATE.SPEAKING,
  VOICE_STATE.MUTED,
  VOICE_STATE.ERROR
]);

/**
 * Política de privacidad local por defecto: sin exfiltración de audio, retención efímera.
 */
export const DEFAULT_VOICE_PRIVACY = {
  allowCloudAudio: false,
  ephemeralRetentionMs: 0,
  pushToTalkOnly: true,
  requireHumanConfirmForExternalEffects: true
};

/** Transiciones permitidas desde cada estado. */
export const VOICE_TRANSITIONS = {
  [VOICE_STATE.IDLE]: [VOICE_STATE.LISTENING, VOICE_STATE.MUTED, VOICE_STATE.ERROR],
  [VOICE_STATE.LISTENING]: [VOICE_STATE.TRANSCRIBING, VOICE_STATE.IDLE, VOICE_STATE.MUTED, VOICE_STATE.ERROR],
  [VOICE_STATE.TRANSCRIBING]: [VOICE_STATE.THINKING, VOICE_STATE.IDLE, VOICE_STATE.ERROR],
  [VOICE_STATE.THINKING]: [VOICE_STATE.SPEAKING, VOICE_STATE.IDLE, VOICE_STATE.ERROR],
  [VOICE_STATE.SPEAKING]: [VOICE_STATE.IDLE, VOICE_STATE.MUTED, VOICE_STATE.ERROR],
  [VOICE_STATE.MUTED]: [VOICE_STATE.IDLE, VOICE_STATE.ERROR],
  [VOICE_STATE.ERROR]: [VOICE_STATE.IDLE]
};