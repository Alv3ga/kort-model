import {
  computeSnoozeUntilMs,
  DEFAULT_SNOOZE_MS,
  parseSnoozeDurationMs
} from "./snooze-policy.mjs";

/**
 * Resolución de respuestas en lenguaje natural para acciones propuestas.
 */
export function resolvePersonalIntent(text) {
  const t = text.trim().replace(/\s+/g, " ");
  if (/^(?:acepta|usa|envía|manda)\s+(?:el\s+)?borrador/i.test(t)) {
    return { intent: "accept_draft", requiresHumanAuth: true };
  }
  if (/^(?:pospon|snooze|aplaza)/i.test(t)) {
    const m = t.match(/(\d+)\s*(?:h|horas?|min)/i);
    return { intent: "snooze", delay: m ? m[0] : "1h", requiresHumanAuth: true };
  }
  if (/^(?:recu[eé]rdame|recordatorio)/i.test(t)) {
    return { intent: "remind", requiresHumanAuth: true };
  }
  if (/^(?:convierte|crea(?:me)?)\s+(?:en\s+)?(?:una\s+)?tarea/i.test(t)) {
    return { intent: "create_task", requiresHumanAuth: true };
  }
  if (/^(?:bloquea|reserva)\s+(?:el\s+)?(?:calendario|agenda)/i.test(t)) {
    return { intent: "reserve_calendar_block", requiresHumanAuth: true };
  }
  if (/^modo\s+(?:concentraci[oó]n|focus)\b/i.test(t)) {
    return { intent: "set_mode", mode: "focus", requiresHumanAuth: false };
  }
  if (/^modo\s+(?:descanso|rest)\b/i.test(t)) {
    return { intent: "set_mode", mode: "rest", requiresHumanAuth: false };
  }
  if (/^modo\s+(?:disponible|available)\b/i.test(t)) {
    return { intent: "set_mode", mode: "available", requiresHumanAuth: false };
  }
  return { intent: "unknown", requiresHumanAuth: false };
}

export function applyResolvedIntent(engine, resolved, options = {}) {
  const now = options.now?.() ?? Date.now();
  if (resolved.intent === "set_mode" && resolved.mode) {
    engine.setMode(resolved.mode);
    return { ok: true, message: `Modo ${resolved.mode}` };
  }
  if (resolved.intent === "snooze") {
    const durationMs = parseSnoozeDurationMs(resolved.delay, { defaultMs: DEFAULT_SNOOZE_MS });
    const snoozeUntil = computeSnoozeUntilMs(now, durationMs);
    engine.setSnoozeUntil(snoozeUntil);
    return {
      ok: true,
      message: `Snooze activo hasta ${new Date(snoozeUntil).toISOString()}`,
      snoozeUntil,
      durationMs,
      pendingAuth: resolved.requiresHumanAuth
    };
  }
  if (resolved.intent === "unknown") {
    return { ok: false, message: "No se reconoció una acción personal" };
  }
  return {
    ok: true,
    message: `Acción ${resolved.intent} registrada; pendiente de autorización humana`,
    pendingAuth: resolved.requiresHumanAuth
  };
}