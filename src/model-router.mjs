import { interpret } from "./intents.mjs";

export const TIER_MODELS = Object.freeze({
  1: ["qwen3.5:4b", "gemma3:4b"],
  2: ["qwen3:8b", "qwen3.5:9b"]
});

const COMPLEX_HINT =
  /\b(analiza|refactor|arquitectura|delegaci[oó]n|prioridades|bloqueos|multipaso|c[oó]digo|founder)\b/i;

/**
 * Tier 0: determinista (intents, sin tokens de modelo).
 * Tier 1: conversación corta.
 * Tier 2: consultas complejas o largas.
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