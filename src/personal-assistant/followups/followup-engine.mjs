import { evaluateProactivityDecision } from "../../intelligence/proactivity-gate.mjs";

function normalizeTarget(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

function isFollowUp(event) {
  return event?.origin === "followup" || event?.type === "persistent_followup";
}

function matchesTarget(event, target) {
  const needle = normalizeTarget(target);
  if (!needle) return true;
  const hay = normalizeTarget(`${event.id} ${event.dedupKey} ${event.summary} ${event.context}`);
  return hay.includes(needle);
}

/**
 * Motor de seguimientos persistentes sobre Kort Events.
 * Sobrevive reinicios porque reutiliza el almacén cifrado `personal-events.json`.
 */
export function createFollowUpEngine(options = {}) {
  const nowFn = options.now ?? (() => Date.now());
  const getStore = options.getEventStore;
  if (typeof getStore !== "function") {
    throw new Error("createFollowUpEngine requiere getEventStore");
  }

  async function store() {
    return getStore();
  }

  function listFollowUps(events) {
    return events.filter(isFollowUp);
  }

  async function findOne(target) {
    const events = listFollowUps((await store()).listAll());
    if (!target) return events.at(-1) ?? null;
    return events.find((event) => matchesTarget(event, target)) ?? null;
  }

  return {
    async createFromText(text, extra = {}) {
      const summary = String(text ?? "").trim();
      if (!summary) {
        return { ok: false, text: "Dime qué seguimiento persistente quieres crear." };
      }
      const dueAt = extra.dueAt ?? new Date(nowFn() + 24 * 60 * 60 * 1000).toISOString();
      const recorded = await (await store()).recordOrDedup({
        origin: "followup",
        type: "persistent_followup",
        date: dueAt,
        context: extra.context ?? "personal",
        summary,
        proposal: extra.proposal ?? "Revisar este seguimiento cuando venza, sin ejecutar acciones externas.",
        dedupKey: extra.dedupKey ?? `followup:${normalizeTarget(summary)}`,
        expiresAt: extra.expiresAt ?? new Date(nowFn() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        provenance: extra.provenance ?? [{ source: "user_request", at: new Date(nowFn()).toISOString() }],
        dataMode: extra.dataMode ?? "local_persistent",
        availableAction: "review_followup",
        requiredPermission: "none"
      });
      if (extra.memoryStore?.rememberNow) {
        await extra.memoryStore.rememberNow(`Seguimiento persistente: ${summary}`, "seguimiento");
      }
      return {
        ok: true,
        event: recorded.event,
        isNew: recorded.isNew,
        text: recorded.isNew
          ? `He creado el seguimiento persistente «${summary}». Lo conservaré aunque reinicies Kort o cambies de modelo.`
          : `Ese seguimiento ya existía: «${summary}». No he duplicado el aviso.`
      };
    },
    async list() {
      const events = listFollowUps((await store()).listAll()).filter(
        (event) => event.status !== "resolved" && event.status !== "suppressed"
      );
      if (!events.length) {
        return { ok: true, followUps: [], text: "No hay seguimientos persistentes activos." };
      }
      const lines = [`Seguimientos persistentes (${events.length}):`];
      for (const event of events) {
        const estado =
          event.status === "paused" ? "en pausa" : event.status === "open" ? "activo" : event.status;
        lines.push(`- ${event.summary} · ${estado}`);
      }
      return { ok: true, followUps: events, text: lines.join("\n") };
    },
    async pause(target) {
      const event = await findOne(target);
      if (!event) return { ok: false, text: "No encuentro ese seguimiento persistente." };
      const result = await (await store()).pause(event.id);
      return {
        ok: result.ok,
        event: result.event,
        text: `He pausado el seguimiento «${event.summary}». Puedes reanudarlo cuando quieras.`
      };
    },
    async resume(target) {
      const event = await findOne(target);
      if (!event) return { ok: false, text: "No encuentro ese seguimiento persistente." };
      const result = await (await store()).resume(event.id);
      return {
        ok: result.ok,
        event: result.event,
        text: `He reanudado el seguimiento «${event.summary}».`
      };
    },
    async remove(target) {
      const event = await findOne(target);
      if (!event) return { ok: false, text: "No encuentro ese seguimiento persistente." };
      await (await store()).remove(event.id);
      return { ok: true, text: `He borrado el seguimiento «${event.summary}».` };
    },
    async tick({ silentMode = false, userFocusMode = "available" } = {}) {
      const events = listFollowUps((await store()).listActive());
      const due = [];
      for (const event of events) {
        const dueMs = Date.parse(event.date);
        const isDue = Number.isFinite(dueMs) ? dueMs <= nowFn() : true;
        const decision = evaluateProactivityDecision({
          urgency: event.priority === "high" ? "high" : "medium",
          relevance: 0.9,
          confidence: event.confidence ?? 0.9,
          userFocusMode: silentMode ? "dnd" : userFocusMode,
          alreadyNotified: (event.emitCount ?? 1) > 1,
          suppressedByUser: event.status === "suppressed",
          expired: false,
          materialChange: false,
          actionable: true
        });
        due.push({
          event,
          due: isDue,
          decision: isDue ? decision.decision : "DEFER",
          reason: isDue ? decision.reason : "not_due_yet",
          notify: isDue && decision.decision === "INTERVENE" && !silentMode
        });
      }
      return { ok: true, items: due };
    }
  };
}
