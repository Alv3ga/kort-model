import { interpret } from "./intents.mjs";
import {
  DAILY_LOCAL_MODEL,
  ON_DEMAND_LOCAL_MODEL,
  isExplicitOnDemandRequest,
  routeLocalModel
} from "./llm/local-model-router.mjs";

/** Diario por defecto: ligero, visión + completion + tools, think:false. */
export const DAILY_PRIMARY_MODEL = DAILY_LOCAL_MODEL;
/** El 8B no es fallback diario: solo bajo demanda explícita. */
export const DAILY_FALLBACK_MODEL = DAILY_LOCAL_MODEL;
export const ON_DEMAND_MODEL = ON_DEMAND_LOCAL_MODEL;

export const TIER_MODELS = Object.freeze({
  1: [DAILY_PRIMARY_MODEL, "gemma3:4b"],
  2: [DAILY_PRIMARY_MODEL, ON_DEMAND_MODEL]
});

const COMPLEX_HINT =
  /\b(analiza|refactor|arquitectura|delegaci[oó]n|prioridades|bloqueos|multipaso|c[oó]digo|founder)\b/i;

/**
 * Tier 0: determinista (intents, sin tokens de modelo).
 * Tier 1: conversación / diálogo diario con qwen3.5:4b.
 * Tier 2: complejidad; sigue en 4B salvo demanda explícita de qwen3:8b.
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
  if (config.model) return config.model;
  if (isExplicitOnDemandRequest(config.text ?? "", config)) return ON_DEMAND_MODEL;
  const list = prefer[tier];
  if (!list?.length) throw new Error(`Sin modelos para tier ${tier}`);
  return list[0];
}

/**
 * Elige el modelo diario: qwen3.5:4b salvo demanda explícita de qwen3:8b.
 * `installed` es un Set o iterable de nombres Ollama.
 */
export function resolveDailyModel({
  requested = null,
  installed = null,
  primary = DAILY_PRIMARY_MODEL,
  fallback = DAILY_FALLBACK_MODEL,
  text = "",
  demand8b = false
} = {}) {
  const routed = routeLocalModel({
    text,
    installed,
    demand8b: demand8b || requested === ON_DEMAND_MODEL,
    model: requested
  });
  const names = installed
    ? installed instanceof Set
      ? installed
      : new Set(installed)
    : null;
  const prefer = requested && String(requested).trim() ? String(requested).trim() : primary;
  if (prefer === ON_DEMAND_MODEL || routed.explicitDemand) {
    if (!names || names.has(ON_DEMAND_MODEL)) return ON_DEMAND_MODEL;
    return routed.model;
  }
  if (!names) return prefer === ON_DEMAND_MODEL ? ON_DEMAND_MODEL : DAILY_PRIMARY_MODEL;
  if (names.has(prefer) && prefer !== ON_DEMAND_MODEL) return prefer;
  if (names.has(fallback)) return fallback;
  if (names.has(primary)) return primary;
  return prefer;
}
