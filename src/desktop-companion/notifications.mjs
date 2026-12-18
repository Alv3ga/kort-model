/** Cola de avisos proactivos gobernados (anti-spam, silencio, snooze). */

export const NOTIFICATION_PRIORITIES = Object.freeze(["baja", "normal", "alta", "critica"]);

const PRIORITY_RANK = Object.freeze({ baja: 0, normal: 1, alta: 2, critica: 3 });

export function createProactiveNotificationQueue(options = {}) {
  const minIntervalMs = options.minIntervalMs ?? 30_000;
  const maxQueue = options.maxQueue ?? 8;
  const maxSuppressAttempts = options.maxSuppressAttempts ?? 6;
  const queueTtlMs = options.queueTtlMs ?? 24 * 60 * 60 * 1000;
  let silencedUntil = 0;
  let snoozeUntil = 0;
  let lastShownAt = -Infinity;
  /** @type {{ id: string, priority: string, title: string, body: string, source: string, enqueuedAt: number, suppressAttempts?: number }[]} */
  let queue = [];

  function purgeExpired(now) {
    queue = queue.filter(
      (item) =>
        now - item.enqueuedAt < queueTtlMs &&
        (item.suppressAttempts ?? 0) < maxSuppressAttempts
    );
  }

  function rank(priority) {
    return PRIORITY_RANK[priority] ?? PRIORITY_RANK.normal;
  }

  return {
    silence(untilMs) {
      silencedUntil = Math.max(silencedUntil, untilMs);
      return silencedUntil;
    },
    snooze(untilMs) {
      snoozeUntil = Math.max(snoozeUntil, untilMs);
      return snoozeUntil;
    },
    disabledUntil(now = Date.now()) {
      return Math.max(silencedUntil, snoozeUntil) > now;
    },
    enqueue(event) {
      const now = Date.now();
      purgeExpired(now);
      const id = String(event.id ?? "");
      if (!id) {
        throw new Error("Aviso sin id: fail-closed");
      }
      const existing = queue.find((n) => n.id === id);
      if (existing) {
        return { item: existing, deduped: true };
      }
      const priority = NOTIFICATION_PRIORITIES.includes(event.priority) ? event.priority : "normal";
      const item = {
        id,
        priority,
        title: String(event.title ?? ""),
        body: String(event.body ?? ""),
        source: String(event.source ?? "harness"),
        enqueuedAt: now,
        suppressAttempts: 0,
      };
      queue.push(item);
      queue.sort((a, b) => rank(b.priority) - rank(a.priority) || a.enqueuedAt - b.enqueuedAt);
      if (queue.length > maxQueue) {
        const drop = queue.filter((n) => n.priority === "baja").pop();
        if (drop) queue = queue.filter((n) => n.id !== drop.id);
        else queue = queue.slice(0, maxQueue);
      }
      return { item, deduped: false };
    },
    hasQueuedId(id) {
      return queue.some((n) => n.id === id);
    },
    /**
     * Intenta mostrar el siguiente aviso respetando intervalo mínimo y silencio.
     * @returns {{ item: object, suppressed: boolean, reason?: string } | null}
     */
    popForDisplay(now = Date.now()) {
      purgeExpired(now);
      if (queue.length === 0) return null;

      const bumpOrDropHead = (reason) => {
        const top = queue[0];
        top.suppressAttempts = (top.suppressAttempts ?? 0) + 1;
        if (top.suppressAttempts >= maxSuppressAttempts) {
          queue.shift();
          return { item: top, suppressed: true, reason: "expired_max_suppress", dropped: true };
        }
        return { item: top, suppressed: true, reason };
      };

      if (this.disabledUntil(now)) {
        return bumpOrDropHead("silenced_or_snoozed");
      }
      const top = queue[0];
      if (top.priority !== "critica" && now - lastShownAt < minIntervalMs) {
        return bumpOrDropHead("rate_limited");
      }
      queue.shift();
      lastShownAt = now;
      return { item: top, suppressed: false };
    },
    peek() {
      return queue[0] ? { ...queue[0] } : null;
    },
    size() {
      return queue.length;
    },
    clear() {
      queue = [];
    },
  };
}

/**
 * Adaptador de eventos del harness local → cola de avisos (solo metadatos, sin PII).
 * @param {{ type: string, payload?: object }} harnessEvent
 */
export function mapHarnessEventToNotification(harnessEvent) {
  const type = harnessEvent?.type ?? "unknown";
  const base = { source: "harness", priority: "normal", title: "", body: "" };
  switch (type) {
    case "receipt_confirmada":
      return { ...base, id: `rcpt-${harnessEvent.payload?.accion ?? "accion"}`, priority: "baja", title: "Acción confirmada", body: harnessEvent.payload?.accion ?? "" };
    case "receipt_fallida":
      return { ...base, id: `fail-${harnessEvent.payload?.accion ?? "accion"}`, priority: "alta", title: "Acción no completada", body: harnessEvent.payload?.accion ?? "" };
    case "founder_stale":
      return { ...base, id: "founder-stale", priority: "normal", title: "Registro Founder obsoleto", body: "La observación supera el umbral local." };
    case "harness_turn_failed":
      return { ...base, id: "turn-failed", priority: "alta", title: "Turno con fallo", body: "Revisa el recibo local." };
    default:
      return { ...base, id: `evt-${type}`, title: "Evento local", body: type };
  }
}