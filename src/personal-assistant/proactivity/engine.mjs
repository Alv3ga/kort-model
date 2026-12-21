import {
  evaluateProactivityDecision,
  mapPriorityToUrgency
} from "../../intelligence/proactivity-gate.mjs";
import { createAttentionBudget } from "./attention-budget.mjs";
import { createDedupRegistry } from "./dedup.mjs";
import { createPreferenceStore } from "./preference-store.mjs";

const MODE_POLICY = {
  focus: { minPriority: "high", allowPersonal: false, progressive: true },
  rest: { minPriority: "urgent", allowPersonal: false, progressive: false },
  available: { minPriority: "normal", allowPersonal: true, progressive: true }
};

const PRIORITY_RANK = { low: 0, normal: 1, high: 2, urgent: 3 };

function meetsThreshold(priority, minPriority) {
  return (PRIORITY_RANK[priority] ?? 0) >= (PRIORITY_RANK[minPriority] ?? 0);
}

/**
 * Motor determinista de eventos (0 tokens), unificado sobre la puerta canónica
 * `src/intelligence/proactivity-gate.mjs` (E10).
 */
export function createProactivityEngine(options = {}) {
  const preferences = createPreferenceStore(options.preferences);
  const dedup = createDedupRegistry(options.dedup);
  const attention = options.attentionBudget === false ? null : createAttentionBudget(options.attentionBudget);
  let mode = options.mode ?? "available";
  let snoozeUntil = 0;

  return {
    getMode() {
      return mode;
    },
    getSnoozeUntil() {
      return snoozeUntil;
    },
    setSnoozeUntil(untilMs) {
      const t = Number(untilMs);
      if (!Number.isFinite(t) || t <= 0) throw new Error("Snooze inválido (fail-closed)");
      snoozeUntil = Math.max(snoozeUntil, t);
      return snoozeUntil;
    },
    clearSnooze() {
      snoozeUntil = 0;
    },
    isSnoozed(now = Date.now()) {
      return snoozeUntil > now;
    },
    setMode(next) {
      if (!MODE_POLICY[next]) throw new Error("Modo no válido");
      mode = next;
      return mode;
    },
    evaluateDecision(context = {}) {
      const now = options.now?.() ?? Date.now();
      return evaluateProactivityDecision({
        userFocusMode: mode,
        silentMode: snoozeUntil > now,
        ...context
      });
    },
    preferences,
    attention,
    ingestSignals({ classifiedEmails = [], calendarConflicts = [], pendingThreads = [], quietHours = false }) {
      const now = options.now?.() ?? Date.now();
      if (snoozeUntil > now) return [];

      const alerts = [];
      const policy = MODE_POLICY[mode];

      for (const email of classifiedEmails) {
        if (preferences.isSuppressed(email.category)) continue;
        const context = preferences.contextFor(email.threadId, email.context);
        if (!policy.allowPersonal && context === "personal") continue;
        const priority = preferences.scorePriority(email.priority, [email.category]);
        if (!meetsThreshold(priority, policy.minPriority)) continue;

        alerts.push({
          kind: "email",
          sourceId: email.threadId,
          priority,
          context,
          actionable: email.actionable !== false,
          summary: email.pendingReply ? `Respuesta pendiente: ${email.subject}` : `Importante: ${email.subject}`,
          progressive: policy.progressive
        });
      }

      for (const c of calendarConflicts) {
        alerts.push({
          kind: "calendar_conflict",
          sourceId: `${c.eventA}:${c.eventB}`,
          priority: "high",
          context: "professional",
          actionable: true,
          summary: `Conflicto de agenda entre ${c.eventA} y ${c.eventB}`,
          progressive: policy.progressive
        });
      }

      for (const t of pendingThreads) {
        alerts.push({
          kind: "unanswered_thread",
          sourceId: t.id,
          priority: t.priority ?? "normal",
          context: t.context ?? "professional",
          actionable: t.actionable !== false,
          summary: `Sin respuesta: ${t.subject}`,
          progressive: policy.progressive
        });
      }

      const gated = alerts.filter((a) => {
        const res = evaluateProactivityDecision({
          urgency: mapPriorityToUrgency(a.priority),
          relevance: a.priority === "low" ? 0.5 : 0.85,
          userFocusMode: mode,
          quietHours: Boolean(quietHours),
          silentMode: snoozeUntil > now,
          actionable: a.actionable !== false
        });
        return res.decision === "INTERVENE";
      });

      const deduped = gated.filter((a) => dedup.shouldEmit(a, options.now?.() ?? Date.now()));
      if (!attention) return deduped;
      return deduped.filter((a) => {
        const gate = attention.shouldEmitSpontaneous(a);
        return gate.allow;
      });
    },
    flushAttentionDigest() {
      return attention?.flushBatchDigest() ?? { alerts: [], receipt: null };
    },
    buildDailySummary({ classifiedEmails, events, conflicts }) {
      const professional = classifiedEmails.filter((e) => e.context === "professional");
      const personal = classifiedEmails.filter((e) => e.context === "personal");
      return {
        date: new Date().toISOString().slice(0, 10),
        mode,
        counts: {
          professionalEmails: professional.length,
          personalEmails: personal.length,
          events: events.length,
          conflicts: conflicts.length,
          pendingReplies: classifiedEmails.filter((e) => e.pendingReply).length
        },
        highlights: [
          ...classifiedEmails.filter((e) => e.important).map((e) => `Correo: ${e.subject}`),
          ...conflicts.map((c) => `Conflicto: ${c.eventA} ↔ ${c.eventB}`)
        ].slice(0, 8),
        recoveredPending: classifiedEmails.filter((e) => e.pendingReply).map((e) => e.subject)
      };
    }
  };
}
