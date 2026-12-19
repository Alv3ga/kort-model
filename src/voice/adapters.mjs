import { resolveVoiceLocale } from "./languages.mjs";
import { assertLocalOnlyAdapter } from "./privacy.mjs";

/**
 * @typedef {Object} LocalSttAdapter
 * @property {string} id
 * @property {true} localOnly
 * @property {(audio: Uint8Array, options?: { locale?: string }) => Promise<{ text: string, locale: string }>} transcribe
 */

/**
 * @typedef {Object} LocalTtsAdapter
 * @property {string} id
 * @property {true} localOnly
 * @property {(text: string, options?: { locale?: string, signal?: AbortSignal }) => Promise<{ audio: Uint8Array, durationMs: number, interrupted?: boolean }>} synthesize
 * @property {() => void} [stop]
 */

export function assertLocalSttAdapter(adapter) {
  assertLocalOnlyAdapter(adapter, "STT");
  if (typeof adapter.transcribe !== "function") {
    const err = new Error("LocalSttAdapter inválido");
    err.code = "VOICE_ADAPTER_INVALID";
    throw err;
  }
}

export function assertLocalTtsAdapter(adapter) {
  assertLocalOnlyAdapter(adapter, "TTS");
  if (typeof adapter.synthesize !== "function") {
    const err = new Error("LocalTtsAdapter inválido");
    err.code = "VOICE_ADAPTER_INVALID";
    throw err;
  }
}

const MOCK_UTTERANCES = Object.freeze({
  "utt-hola": {
    "es-ES": "Hola Kort, ¿cómo van mis proyectos?",
    "fr-FR": "Bonjour Kort, comment vont mes projets ?",
    "en-US": "Hello Kort, how are my projects going?"
  },
  "utt-mode-focus": {
    "es-ES": "modo concentración",
    "fr-FR": "mode concentration",
    "en-US": "focus mode"
  },
  "utt-docs": {
    "es-ES": "lee el documento local",
    "fr-FR": "lis le document local",
    "en-US": "read the local document"
  }
});

function hashAudio(audio) {
  let h = 0;
  for (let i = 0; i < audio.length; i += 1) {
    h = (h * 31 + audio[i]) >>> 0;
  }
  return h;
}

function utteranceText(entry, locale) {
  if (!entry) return "texto sintético no reconocido";
  if (typeof entry === "string") return entry;
  return entry[locale] ?? entry["es-ES"] ?? "texto sintético no reconocido";
}

/**
 * STT mock determinista para CI: sin hardware, sin red y sin descargas.
 * El audio lleva el prefijo UTF-8 `kort-mock:` + utteranceId.
 */
export function createMockLocalSttAdapter(options = {}) {
  const utterances = { ...MOCK_UTTERANCES, ...options.utterances };
  const defaultLocale = resolveVoiceLocale(options.locale);
  return {
    id: "mock-local-stt",
    localOnly: true,
    engine: "mock",
    async transcribe(audio, transcribeOpts = {}) {
      const locale = resolveVoiceLocale(transcribeOpts.locale ?? defaultLocale);
      const bytes = audio instanceof Uint8Array ? audio : new Uint8Array(audio ?? []);
      const raw = new TextDecoder().decode(bytes);
      if (raw.startsWith("kort-mock:")) {
        const key = raw.slice("kort-mock:".length).trim();
        return { text: utteranceText(utterances[key], locale), locale };
      }
      const keys = Object.keys(utterances);
      const bucket = hashAudio(bytes) % Math.max(keys.length, 1);
      return { text: utteranceText(utterances[keys[bucket] ?? keys[0]], locale), locale };
    }
  };
}

/**
 * TTS mock determinista. `stop()` corta la síntesis en curso para barge_in.
 */
export function createMockLocalTtsAdapter(options = {}) {
  const defaultLocale = resolveVoiceLocale(options.locale);
  let current = null;

  return {
    id: "mock-local-tts",
    localOnly: true,
    engine: "mock",
    stop() {
      if (current) {
        current.interrupted = true;
        current.reject?.(Object.assign(new Error("tts_interrupted"), { code: "VOICE_TTS_INTERRUPTED" }));
        current = null;
      }
    },
    async synthesize(text, synthOpts = {}) {
      const locale = resolveVoiceLocale(synthOpts.locale ?? defaultLocale);
      const durationMs = Math.min(8000, 40 + String(text ?? "").length * 12);
      const holdMs = Number.isFinite(options.holdMs) ? options.holdMs : 0;
      const audio = new TextEncoder().encode(`kort-tts-mock:${locale}:${text}`);

      if (synthOpts.signal?.aborted) {
        return { audio: new Uint8Array(0), durationMs: 0, interrupted: true, locale };
      }

      if (holdMs <= 0) {
        return { audio, durationMs, interrupted: false, locale };
      }

      return await new Promise((resolve) => {
        let settled = false;
        const finish = (result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          current = null;
          resolve(result);
        };
        const timer = setTimeout(() => {
          finish({ audio, durationMs, interrupted: false, locale });
        }, holdMs);
        const onAbort = () => {
          finish({ audio: new Uint8Array(0), durationMs: 0, interrupted: true, locale });
        };
        current = {
          interrupted: false,
          reject: () => onAbort()
        };
        synthOpts.signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
  };
}

export { MOCK_UTTERANCES };
