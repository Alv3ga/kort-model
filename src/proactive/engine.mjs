import {
  evaluateProactivityDecision,
  mapPriorityToUrgency
} from "../intelligence/proactivity-gate.mjs";
import { detectConflicts } from "../personal-assistant/adapters/calendar/calendar-adapter.mjs";
import { formatDesktopNotification } from "../personal-assistant/desktop-bridge/notifications.mjs";
import { createAttentionBudget } from "../personal-assistant/proactivity/attention-budget.mjs";
import { createDedupRegistry } from "../personal-assistant/proactivity/dedup.mjs";
import { createProactivityEngine } from "../personal-assistant/proactivity/engine.mjs";
import { createPreferenceStore } from "../personal-assistant/proactivity/preference-store.mjs";
import { resolveNowFn } from "./clock.mjs";
import { assertInterventionMode, evaluateIntervention, receiptForDecision } from "./intervention.mjs";
import { isInQuietHours, localDayKey, normalizeQuietHours, quietHoursDecision } from "./quiet-hours.mjs";
import { createProactiveStore } from "./store.mjs";

const PRIORITY_RANK = Object.freeze({ low: 0, normal: 1, high: 2, urgent: 3 });
const DAY_MS = 24 * 60 * 60 * 1000;

function rank(priority) {
  return PRIORITY_RANK[priority] ?? PRIORITY_RANK.normal;
}

function iso(ms) {
  return new Date(ms).toISOString();
}

function parseDue(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error("Plazo inválido (fail-closed)");
  return parsed;
}

function emissionKey(item) {
  return `${item.kind}:${item.sourceId}:${item.occurrence ?? "once"}`;
}

/**
 * Motor de proactividad y acompañamiento.
 * Reutiliza presupuesto de atención, deduplicación, preferencias, recibos y agenda existentes.
 */
export async function createProactiveCompanion(options = {}) {
  const nowFn = resolveNowFn(options.now ?? options.clock);
  const timeZone = options.timeZone ?? options.quietHours?.timeZone ?? "UTC";
  const store = options.store ?? (await createProactiveStore({ filePath: options.storePath ?? null }));
  const persisted = store.read();

  let interventionMode = assertInterventionMode(options.interventionMode ?? persisted.interventionMode ?? "suggest");
  let quietHours = normalizeQuietHours({
    timeZone,
    ...(persisted.quietHours ?? {}),
    ...(options.quietHours ?? {})
  });

  const preferences = createPreferenceStore(options.preferences ?? persisted.preferences ?? {});
  const dedup = createDedupRegistry({
    cooldownMs: options.dedup?.cooldownMs ?? 15 * 60 * 1000
  });
  if (persisted.dedup) dedup.loadState(persisted.dedup);

  const dayKey = () => localDayKey(nowFn(), timeZone);
  const attention = createAttentionBudget({
    dailyCap: options.attentionBudget?.dailyCap ?? 12,
    now: nowFn,
    dayKey,
    ...(options.attentionBudget ?? {}),
    now: nowFn,
    dayKey
  });
  if (persisted.attention) attention.loadState(persisted.attention);

  const signals = createProactivityEngine({
    mode: options.operatingMode ?? persisted.operatingMode ?? "available",
    now: nowFn,
    preferences: options.preferences ?? persisted.preferences ?? {},
    dedup: { cooldownMs: options.dedup?.cooldownMs ?? 15 * 60 * 1000 },
    attentionBudget: false
  });

  const state = {
    reminders: persisted.reminders ?? [],
    commitments: persisted.commitments ?? [],
    tasks: persisted.tasks ?? [],
    projects: persisted.projects ?? [],
    news: persisted.news ?? [],
    agendaEvents: persisted.agendaEvents ?? [],
    observations: persisted.observations ?? [],
    suggestions: persisted.suggestions ?? [],
    executed: persisted.executed ?? [],
    deferred: persisted.deferred ?? [],
    emittedKeys: new Set(persisted.emittedKeys ?? []),
    lastTickAt: persisted.lastTickAt ?? null,
    lastDailyAgendaDay: persisted.lastDailyAgendaDay ?? null,
    lastPeriodicReviewAt: persisted.lastPeriodicReviewAt ?? null,
    lastProjectFollowUpAt: persisted.lastProjectFollowUpAt ?? null,
    lastNewsDigestDay: persisted.lastNewsDigestDay ?? null
  };

  const reviewEveryMs = options.reviewEveryMs ?? DAY_MS;
  const projectStaleMs = options.projectStaleMs ?? 2 * DAY_MS;
  const deadlineSoonMs = options.deadlineSoonMs ?? 24 * 60 * 60 * 1000;

  async function persist() {
    await store.write({
      interventionMode,
      operatingMode: signals.getMode(),
      quietHours,
      preferences: preferences.export(),
      attention: attention.exportState(),
      dedup: dedup.exportState(),
      reminders: state.reminders,
      commitments: state.commitments,
      tasks: state.tasks,
      projects: state.projects,
      news: state.news,
      agendaEvents: state.agendaEvents,
      observations: state.observations.slice(-200),
      suggestions: state.suggestions.slice(-200),
      executed: state.executed.slice(-200),
      deferred: state.deferred,
      emittedKeys: [...state.emittedKeys],
      lastTickAt: state.lastTickAt,
      lastDailyAgendaDay: state.lastDailyAgendaDay,
      lastPeriodicReviewAt: state.lastPeriodicReviewAt,
      lastProjectFollowUpAt: state.lastProjectFollowUpAt,
      lastNewsDigestDay: state.lastNewsDigestDay
    });
  }

  function alreadyEmitted(item) {
    return state.emittedKeys.has(emissionKey(item));
  }

  function markEmitted(item) {
    state.emittedKeys.add(emissionKey(item));
  }

  function observe(item, extra = {}) {
    const record = {
      at: iso(nowFn()),
      kind: item.kind,
      sourceId: item.sourceId,
      priority: item.priority,
      summary: item.summary,
      ...extra
    };
    state.observations.push(record);
    return record;
  }

  function collectDeadlineItems(now) {
    const items = [];
    for (const reminder of state.reminders) {
      if (reminder.status === "done" || reminder.status === "cancelled") continue;
      const dueAt = parseDue(reminder.dueAt);
      if (dueAt > now) continue;
      items.push({
        kind: "reminder",
        sourceId: reminder.id,
        occurrence: reminder.dueAt,
        priority: reminder.priority ?? "normal",
        summary: reminder.title,
        dueAt,
        overdue: dueAt < now,
        action: "personal.remind.local",
        payload: { reminderId: reminder.id }
      });
    }
    for (const commitment of state.commitments) {
      if (commitment.status === "done" || commitment.status === "cancelled") continue;
      const dueAt = parseDue(commitment.dueAt);
      const overdue = dueAt < now;
      const soon = dueAt - now <= deadlineSoonMs && dueAt >= now;
      if (!overdue && !soon) continue;
      items.push({
        kind: overdue ? "commitment_overdue" : "commitment_due_soon",
        sourceId: commitment.id,
        occurrence: `${commitment.dueAt}:${overdue ? "overdue" : "soon"}`,
        priority: overdue ? "urgent" : commitment.priority ?? "high",
        summary: overdue
          ? `Compromiso vencido: ${commitment.title}`
          : `Plazo próximo: ${commitment.title}`,
        dueAt,
        overdue,
        action: "personal.local.notify",
        payload: { commitmentId: commitment.id }
      });
    }
    return items;
  }

  function collectPeriodicItems(now) {
    const items = [];
    const day = dayKey();
    if (state.lastDailyAgendaDay !== day && !isInQuietHours(now, quietHours)) {
      const agenda = buildDailyAgenda(now);
      items.push({
        kind: "daily_agenda",
        sourceId: day,
        occurrence: day,
        priority: "normal",
        summary: `Agenda del día ${day}: ${agenda.events.length} eventos, ${agenda.reminders.length} recordatorios`,
        action: "personal.local.notify",
        payload: { agenda }
      });
    }

    if (state.lastPeriodicReviewAt == null || now - state.lastPeriodicReviewAt >= reviewEveryMs) {
      const open = state.tasks.filter((t) => t.status !== "done" && t.status !== "cancelled");
      if (open.length) {
        items.push({
          kind: "task_review",
          sourceId: "periodic-review",
          occurrence: day,
          priority: open.some((t) => t.priority === "urgent" || t.priority === "high") ? "high" : "normal",
          summary: `Revisión periódica: ${open.length} tareas abiertas`,
          action: "personal.local.notify",
          payload: { openTaskIds: open.map((t) => t.id) }
        });
      }
    }

    if (state.lastProjectFollowUpAt == null || now - state.lastProjectFollowUpAt >= reviewEveryMs) {
      for (const project of state.projects) {
        if (project.status === "done" || project.status === "cancelled") continue;
        const updatedAt = project.updatedAt ? parseDue(project.updatedAt) : 0;
        if (now - updatedAt < projectStaleMs) continue;
        items.push({
          kind: "project_followup",
          sourceId: project.id,
          occurrence: day,
          priority: project.priority ?? "normal",
          summary: `Seguimiento de proyecto: ${project.title}`,
          action: "personal.local.notify",
          payload: { projectId: project.id }
        });
      }
    }

    if (state.lastNewsDigestDay !== day && !isInQuietHours(now, quietHours)) {
      const important = state.news.filter((n) => n.important !== false && !n.digested);
      if (important.length) {
        items.push({
          kind: "news_digest",
          sourceId: day,
          occurrence: day,
          priority: important.some((n) => n.priority === "urgent") ? "high" : "normal",
          summary: `Novedades importantes: ${important.map((n) => n.title).slice(0, 4).join("; ")}`,
          action: "personal.local.notify",
          payload: { newsIds: important.map((n) => n.id) }
        });
      }
    }

    for (const news of state.news) {
      if (news.important === false || news.digested) continue;
      if (alreadyEmitted({ kind: "news_item", sourceId: news.id, occurrence: "once" })) continue;
      items.push({
        kind: "news_item",
        sourceId: news.id,
        occurrence: "once",
        priority: news.priority ?? "normal",
        summary: news.title,
        action: "personal.local.notify",
        payload: { newsId: news.id }
      });
    }

    return items;
  }

  function collectSignalItems({ classifiedEmails = [], calendarConflicts = [], pendingThreads = [] } = {}) {
    const alerts = signals.ingestSignals({ classifiedEmails, calendarConflicts, pendingThreads });
    return alerts.map((alert) => ({
      kind: alert.kind,
      sourceId: alert.sourceId,
      occurrence: "signal",
      priority: alert.priority,
      summary: alert.summary,
      action: "personal.local.notify",
      payload: { alert }
    }));
  }

  function applyPreferenceFilters(item) {
    if (item.category && preferences.isSuppressed(item.category)) return false;
    return true;
  }

  function executeLocal(item, decision) {
    const at = nowFn();
    if (item.kind === "reminder") {
      const reminder = state.reminders.find((r) => r.id === item.sourceId);
      if (reminder && reminder.status !== "done") {
        reminder.status = "notified";
        reminder.notifiedAt = iso(at);
      }
    }
    if (item.kind === "news_digest") {
      for (const news of state.news) {
        if (item.payload?.newsIds?.includes(news.id)) news.digested = true;
      }
    }
    const receipt = receiptForDecision(decision, item.payload ?? {}, iso(at));
    const executed = {
      at: iso(at),
      kind: item.kind,
      sourceId: item.sourceId,
      action: decision.action,
      receipt
    };
    state.executed.push(executed);
    return executed;
  }

  function dispatchItem(item, now, buckets) {
    if (!applyPreferenceFilters(item)) {
      observe(item, { skipped: "preference_suppress" });
      return;
    }
    if (alreadyEmitted(item) && item.kind !== "email" && item.kind !== "calendar_conflict") {
      observe(item, { skipped: "already_emitted" });
      return;
    }

    const quiet = quietHoursDecision(now, item, quietHours);
    observe(item, { quiet: quiet.quiet, deferred: quiet.defer });

    if (quiet.defer) {
      if (!state.deferred.some((d) => emissionKey(d) === emissionKey(item))) {
        state.deferred.push(item);
      }
      buckets.deferred.push(item);
      return;
    }

    const canonicalGate = evaluateProactivityDecision({
      urgency: mapPriorityToUrgency(item.urgency ?? item.priority),
      relevance: item.relevance ?? (item.priority === "low" ? 0.5 : 0.85),
      importance: item.importance ?? null,
      opportunity: item.opportunity ?? 1.0,
      userFocusMode: signals.getMode(),
      quietHours: false,
      silentMode: Boolean(item.silentMode || signals.isSnoozed(now)),
      suppressedByUser: Boolean(item.suppressedByUser),
      expired: Boolean(item.expired),
      actionable: item.actionable !== false
    });
    if (canonicalGate.decision === "STAY_SILENT") {
      observe(item, { skipped: canonicalGate.reason, canonicalGate });
      return;
    }
    if (canonicalGate.decision === "DEFER") {
      if (!state.deferred.some((d) => emissionKey(d) === emissionKey(item))) {
        state.deferred.push(item);
      }
      buckets.deferred.push(item);
      return;
    }

    if (interventionMode === "observe") {
      markEmitted(item);
      buckets.observations.push(item);
      return;
    }

    const dedupAlert = { kind: item.kind, sourceId: item.sourceId, summary: item.summary };
    if (!dedup.shouldEmit(dedupAlert, now)) {
      observe(item, { skipped: "dedup_window" });
      buckets.deduped.push(item);
      return;
    }

    const gate = attention.shouldEmitSpontaneous({
      kind: item.kind,
      sourceId: item.sourceId,
      context: item.context ?? "personal",
      priority: item.priority
    });
    if (!gate.allow) {
      observe(item, { skipped: gate.reason });
      buckets.batched.push(item);
      return;
    }

    markEmitted(item);
    const decision = evaluateIntervention({
      mode: interventionMode,
      action: item.action ?? "personal.local.notify"
    });

    if (interventionMode === "suggest" || !decision.execute) {
      const suggestion = {
        at: iso(now),
        ...item,
        notification: formatDesktopNotification(
          {
            kind: item.kind,
            sourceId: item.sourceId,
            priority: item.priority,
            summary: item.summary,
            progressive: true
          },
          signals.getMode()
        ),
        requiresConfirmation: decision.requiresConfirmation !== false
      };
      state.suggestions.push(suggestion);
      buckets.suggestions.push(suggestion);
      return;
    }

    buckets.actions.push(executeLocal(item, decision));
  }

  function flushDeferred(now, buckets) {
    if (isInQuietHours(now, quietHours) && !quietHours.allowUrgent) return;
    const pending = state.deferred.splice(0, state.deferred.length);
    for (const item of pending) {
      dispatchItem(item, now, buckets);
    }
  }

  function buildDailyAgenda(now = nowFn()) {
    const day = localDayKey(now, timeZone);
    const events = state.agendaEvents.filter((evt) => String(evt.start ?? "").startsWith(day) || localDayKey(parseDue(evt.start), timeZone) === day);
    const reminders = state.reminders.filter((r) => localDayKey(parseDue(r.dueAt), timeZone) === day);
    const commitments = state.commitments.filter((c) => localDayKey(parseDue(c.dueAt), timeZone) === day);
    return {
      date: day,
      events,
      reminders,
      commitments,
      conflicts: detectConflicts(events),
      generatedAt: iso(now)
    };
  }

  async function tick(input = {}) {
    const now = nowFn();
    const observationsBefore = state.observations.length;
    const buckets = {
      observations: [],
      suggestions: [],
      actions: [],
      deferred: [],
      batched: [],
      deduped: [],
      recoveredOverdue: []
    };

    const downtime = state.lastTickAt != null && now - state.lastTickAt > 60_000;
    const deadlineItems = collectDeadlineItems(now);
    if (downtime) {
      for (const item of deadlineItems.filter((i) => i.overdue && !alreadyEmitted(i))) {
        buckets.recoveredOverdue.push(item);
      }
    }

    flushDeferred(now, buckets);

    const candidates = [
      ...deadlineItems,
      ...collectPeriodicItems(now),
      ...collectSignalItems(input.signals ?? {})
    ].sort((a, b) => rank(b.priority) - rank(a.priority));

    for (const item of candidates) {
      dispatchItem(item, now, buckets);
    }

    const day = dayKey();
    if (!isInQuietHours(now, quietHours)) {
      if (state.lastDailyAgendaDay !== day) state.lastDailyAgendaDay = day;
      if (state.lastNewsDigestDay !== day) state.lastNewsDigestDay = day;
    }
    if (state.lastPeriodicReviewAt == null || now - state.lastPeriodicReviewAt >= reviewEveryMs) {
      if (!isInQuietHours(now, quietHours)) state.lastPeriodicReviewAt = now;
    }
    if (state.lastProjectFollowUpAt == null || now - state.lastProjectFollowUpAt >= reviewEveryMs) {
      if (!isInQuietHours(now, quietHours)) state.lastProjectFollowUpAt = now;
    }

    state.lastTickAt = now;
    await persist();
    buckets.observations = state.observations.slice(observationsBefore);

    return {
      at: iso(now),
      day,
      interventionMode,
      quietHours: isInQuietHours(now, quietHours),
      downtimeCatchUp: downtime,
      agenda: buildDailyAgenda(now),
      ...buckets,
      attention: attention.exportState()
    };
  }

  async function addRecord(collection, record, required) {
    for (const field of required) {
      if (record?.[field] == null || record[field] === "") {
        throw new Error(`Falta ${field} (fail-closed)`);
      }
    }
    const stored = { status: "open", priority: "normal", ...record };
    state[collection].push(stored);
    await persist();
    return stored;
  }

  return {
    store,
    preferences,
    attention,
    dedup,
    signals,
    getInterventionMode() {
      return interventionMode;
    },
    async setInterventionMode(mode) {
      interventionMode = assertInterventionMode(mode);
      await persist();
      return interventionMode;
    },
    getQuietHours() {
      return { ...quietHours };
    },
    async setQuietHours(next) {
      quietHours = normalizeQuietHours({ ...quietHours, ...next });
      await persist();
      return this.getQuietHours();
    },
    setOperatingMode(mode) {
      return signals.setMode(mode);
    },
    addReminder(record) {
      return addRecord("reminders", record, ["id", "title", "dueAt"]);
    },
    addCommitment(record) {
      return addRecord("commitments", record, ["id", "title", "dueAt"]);
    },
    addTask(record) {
      return addRecord("tasks", record, ["id", "title"]);
    },
    addProject(record) {
      return addRecord("projects", { updatedAt: iso(nowFn()), ...record }, ["id", "title"]);
    },
    addNews(record) {
      return addRecord("news", { important: true, ...record }, ["id", "title"]);
    },
    async setAgendaEvents(events) {
      state.agendaEvents = Array.isArray(events) ? events : [];
      await persist();
      return state.agendaEvents;
    },
    async complete(collection, id) {
      const item = state[collection]?.find((entry) => entry.id === id);
      if (!item) throw new Error("Registro no encontrado");
      item.status = "done";
      item.updatedAt = iso(nowFn());
      await persist();
      return item;
    },
    buildDailyAgenda,
    buildNewsDigest() {
      return {
        date: dayKey(),
        items: state.news.filter((n) => n.important !== false).map((n) => ({ id: n.id, title: n.title, priority: n.priority }))
      };
    },
    async requestAction({ action, payload = {}, confirmed = false }) {
      const decision = evaluateIntervention({ mode: interventionMode, action, confirmed });
      const receipt = receiptForDecision(decision, payload, iso(nowFn()));
      if (decision.execute) {
        const executed = executeLocal(
          { kind: "manual_action", sourceId: payload.id ?? action, action, payload },
          decision
        );
        await persist();
        return { decision, receipt: executed.receipt, executed: true };
      }
      observe({ kind: "action_gate", sourceId: decision.action, priority: "normal", summary: decision.reason }, decision);
      await persist();
      return { decision, receipt, executed: false };
    },
    tick,
    snapshot() {
      return store.read();
    },
    exportRuntime() {
      return {
        interventionMode,
        quietHours,
        observations: state.observations,
        suggestions: state.suggestions,
        executed: state.executed,
        deferred: state.deferred,
        emittedKeys: [...state.emittedKeys]
      };
    }
  };
}
