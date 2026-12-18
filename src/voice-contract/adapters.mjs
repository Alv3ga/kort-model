/**
 * Contratos mínimos para STT/TTS locales (sin red por defecto en mocks).
 */

/**
 * @typedef {Object} LocalSttAdapter
 * @property {string} id
 * @property {boolean} localOnly
 * @property {(audio: Uint8Array) => Promise<{ text: string }>} transcribe
 */

/**
 * @typedef {Object} LocalTtsAdapter
 * @property {string} id
 * @property {boolean} localOnly
 * @property {(text: string) => Promise<{ audio: Uint8Array; durationMs: number }>} synthesize
 */

export function assertLocalSttAdapter(adapter) {
  if (!adapter || typeof adapter.transcribe !== "function") {
    throw new Error("LocalSttAdapter inválido");
  }
  if (adapter.localOnly !== true) {
    throw new Error("STT debe ser localOnly=true para el contrato de voz");
  }
}

export function assertLocalTtsAdapter(adapter) {
  if (!adapter || typeof adapter.synthesize !== "function") {
    throw new Error("LocalTtsAdapter inválido");
  }
  if (adapter.localOnly !== true) {
    throw new Error("TTS debe ser localOnly=true para el contrato de voz");
  }
}

/** Mapa determinista utteranceId → texto (fixtures sintéticos). */
const MOCK_UTTERANCES = {
  "utt-founder-projects": "¿Cómo van mis proyectos?",
  "utt-mode-focus": "modo concentración",
  "utt-mode-rest": "modo descanso",
  "utt-mode-available": "modo disponible",
  "utt-external": "acepta el borrador"
};

function hashAudio(audio) {
  let h = 0;
  for (let i = 0; i < audio.length; i += 1) {
    h = (h * 31 + audio[i]) >>> 0;
  }
  return h;
}

/**
 * STT mock: el audio lleva un prefijo UTF-8 `kort-mock:` + utteranceId o se infiere por hash fijo.
 */
export function createMockLocalSttAdapter(options = {}) {
  const utterances = { ...MOCK_UTTERANCES, ...options.utterances };
  return {
    id: "mock-local-stt",
    localOnly: true,
    async transcribe(audio) {
      const raw = new TextDecoder().decode(audio);
      if (raw.startsWith("kort-mock:")) {
        const key = raw.slice("kort-mock:".length).trim();
        return { text: utterances[key] ?? "texto sintético no reconocido" };
      }
      const bucket = hashAudio(audio) % 5;
      const keys = Object.keys(utterances);
      return { text: utterances[keys[bucket] ?? keys[0]] };
    }
  };
}

/**
 * TTS mock: devuelve buffer vacío y duración proporcional al texto.
 */
export function createMockLocalTtsAdapter() {
  return {
    id: "mock-local-tts",
    localOnly: true,
    async synthesize(text) {
      const durationMs = Math.min(8000, 40 + text.length * 12);
      return { audio: new Uint8Array(0), durationMs };
    }
  };
}