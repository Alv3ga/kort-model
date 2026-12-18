/** Política determinista de posponer avisos (snooze) del asistente personal. */

export const DEFAULT_SNOOZE_MS = 60 * 60 * 1000;

/**
 * Parsea duración desde texto NL ("2 horas", "30 min", "1h") o cadena compacta.
 * @param {string} [text]
 * @param {{ defaultMs?: number }} [options]
 * @returns {number} milisegundos
 */
export function parseSnoozeDurationMs(text, options = {}) {
  const defaultMs = options.defaultMs ?? DEFAULT_SNOOZE_MS;
  const raw = String(text ?? "").trim().toLowerCase();
  if (!raw) return defaultMs;
  const m = raw.match(/(\d+)\s*(h(?:oras?)?|m(?:in(?:utos?)?)?)\b/i);
  if (!m) return defaultMs;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return defaultMs;
  const unit = m[2].toLowerCase();
  if (unit.startsWith("h")) return n * 60 * 60 * 1000;
  return n * 60 * 1000;
}

/**
 * @param {number} nowMs
 * @param {number} durationMs
 * @returns {number} timestamp absoluto de reactivación
 */
export function computeSnoozeUntilMs(nowMs, durationMs) {
  const d = Number(durationMs);
  if (!Number.isFinite(d) || d <= 0) {
    throw new Error("Duración de snooze inválida (fail-closed)");
  }
  return nowMs + d;
}

/**
 * @param {number} snoozeUntilMs
 * @param {number} [nowMs]
 */
export function isSnoozeActive(snoozeUntilMs, nowMs = Date.now()) {
  return Number(snoozeUntilMs) > nowMs;
}