/**
 * Horario de silencio. Por defecto 22:00–07:00 en la zona indicada.
 * Soporta ventanas que cruzan medianoche.
 */

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const DEFAULT_QUIET_HOURS = Object.freeze({
  start: "22:00",
  end: "07:00",
  timeZone: "UTC",
  allowUrgent: false
});

function parseHhMm(value, fallback) {
  const raw = String(value ?? fallback);
  const match = raw.match(HHMM);
  if (!match) throw new Error(`Hora de silencio inválida: ${raw}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

export function normalizeQuietHours(input = {}) {
  return {
    start: input.start ?? DEFAULT_QUIET_HOURS.start,
    end: input.end ?? DEFAULT_QUIET_HOURS.end,
    timeZone: input.timeZone ?? DEFAULT_QUIET_HOURS.timeZone,
    allowUrgent: input.allowUrgent === true
  };
}

export function localMinutes(nowMs, timeZone = "UTC") {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(nowMs));
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  const minute = Number(parts.find((p) => p.type === "minute")?.value);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) {
    throw new Error("No se pudo resolver la hora local (fail-closed)");
  }
  return hour * 60 + minute;
}

export function localDayKey(nowMs, timeZone = "UTC") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date(nowMs));
}

export function isInQuietHours(nowMs, quietHours = DEFAULT_QUIET_HOURS) {
  const cfg = normalizeQuietHours(quietHours);
  const start = parseHhMm(cfg.start, DEFAULT_QUIET_HOURS.start);
  const end = parseHhMm(cfg.end, DEFAULT_QUIET_HOURS.end);
  const minutes = localMinutes(nowMs, cfg.timeZone);
  if (start === end) return false;
  if (start < end) return minutes >= start && minutes < end;
  return minutes >= start || minutes < end;
}

export function quietHoursDecision(nowMs, item, quietHours = DEFAULT_QUIET_HOURS) {
  const cfg = normalizeQuietHours(quietHours);
  if (!isInQuietHours(nowMs, cfg)) {
    return { quiet: false, defer: false, reason: null };
  }
  const urgent = item?.priority === "urgent" || item?.overdue === true;
  if (cfg.allowUrgent && urgent) {
    return { quiet: true, defer: false, reason: "urgent_allowed" };
  }
  return { quiet: true, defer: true, reason: "quiet_hours" };
}
