import { interpret } from "./intents.mjs";

/** Primario de razonamiento y diálogo (hallazgo físico Acer: think:false). */
export const DAILY_PRIMARY_MODEL = "qwen3:8b";
/** Fallback ligero co-residente cuando el primario no está instalado. */
export const DAILY_FALLBACK_MODEL = "qwen3.5:4b";

export const TIER_MODELS = Object.freeze({
  1: [DAILY_PRIMARY_MODEL, DAILY_FALLBACK_MODEL, "gemma3:4b"],
  2: [DAILY_PRIMARY_MODEL, DAILY_FALLBACK_MODEL, "qwen3.5:9b"]
});

const COMPLEX_HINT =
  /\b(analiza|refactor|arquitectura|delegaci[oó]n|prioridades|bloqueos|multipaso|c[oó]digo|founder)\b/i;

/**
 * Tier 0: determinista (intents, sin tokens de modelo).
 * Tier 1: conversación / diálogo.
 * Tier 2: consultas complejas o largas.
 * Ambos tiers de modelo usan qwen3:8b como primario y qwen3.5:4b como fallback.
 */
export function routeToTier(text, options = {}) {
  const forced = options.tier;
  if (forced === 0) return { tier: 0, reason: "forced" };
  const intent = interpret(text ?? "");
  if (intent.kind !== "chat") {
    return { tier: 0, reason: `intent:${intent.kind}` };
  }
  const body = intent.text ?? "";
  if (!body.trim()) return { tier: 0, reason: "empty" };
  if (forced === 1 || forced === 2) {
    return { tier: forced, reason: "forced" };
  }
  if (body.length > 280 || COMPLEX_HINT.test(body)) {
    return { tier: 2, reason: "complexity" };
  }
  return { tier: 1, reason: "default-chat" };
}

export function pickModelForTier(tier, config = {}) {
  const prefer = config.models ?? TIER_MODELS;
  if (tier === 0) return null;
  const list = prefer[tier];
  if (!list?.length) throw new Error(`Sin modelos para tier ${tier}`);
  const chosen = config.model ?? list[0];
  return chosen;
}

/**
 * Elige el modelo diario: primario si está instalado, si no el fallback ligero.
 * `installed` es un Set o iterable de nombres Ollama.
 */
export function resolveDailyModel({
  requested = null,
  installed = null,
  primary = DAILY_PRIMARY_MODEL,
  fallback = DAILY_FALLBACK_MODEL
} = {}) {
  const names = installed
    ? installed instanceof Set
      ? installed
      : new Set(installed)
    : null;
  const prefer = requested && String(requested).trim() ? String(requested).trim() : primary;
  if (!names) return prefer;
  if (names.has(prefer)) return prefer;
  if (prefer !== fallback && names.has(fallback)) return fallback;
  if (names.has(primary)) return primary;
  if (names.has(fallback)) return fallback;
  return prefer;
}
