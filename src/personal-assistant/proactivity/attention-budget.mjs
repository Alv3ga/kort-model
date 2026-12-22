import { createHash } from "node:crypto";

/**
 * Presupuesto diario de avisos espontáneos + digest por lotes + aprendizaje auditable (sin pesos ML).
 */
export function createAttentionBudget(options = {}) {
  const dailyCap = options.dailyCap ?? 12;
  const nowFn = options.now ?? (() => Date.now());
  const dayKey = options.dayKey ?? (() => new Date(nowFn()).toISOString().slice(0, 10));

  const state = {
    emittedToday: 0,
    lastDay: dayKey(),
    batchQueue: [],
    dismissed: [],
    postponed: [],
    rules: []
  };

  function rollover() {
    const d = dayKey();
    if (d !== state.lastDay) {
      state.emittedToday = 0;
      state.lastDay = d;
      state.batchQueue = [];
    }
  }

  function receipt(action, detail) {
    const body = { action, detail, day: state.lastDay };
    return { ...body, sha256: createHash("sha256").update(JSON.stringify(body)).digest("hex") };
  }

  function learnFromSignal(alert, kind) {
    const key = `${alert.kind}:${alert.context ?? "any"}`;
    const existing = state.rules.find(r => r.key === key && r.kind === kind);
    if (existing) existing.hits += 1;
    else state.rules.push({ key, kind, hits: 1, createdAt: nowFn() });
  }

  return {
    exportState() {
      rollover();
      return structuredClone(state);
    },
    loadState(snapshot) {
      if (!snapshot || typeof snapshot !== "object") return;
      Object.assign(state, snapshot);
    },
    recordDismissed(alert, reason = "dismissed") {
      rollover();
      state.dismissed.push({ alert, reason, at: nowFn() });
      learnFromSignal(alert, "suppress");
      return receipt("attention.dismiss", { reason });
    },
    recordPostponed(alert, untilMs) {
      rollover();
      state.postponed.push({ alert, until: untilMs, at: nowFn() });
      learnFromSignal(alert, "low_priority");
      return receipt("attention.postpone", { until: untilMs });
    },
    purgeRules({ olderThanMs = 0, keyPrefix = null } = {}) {
      const cutoff = nowFn() - olderThanMs;
      state.rules = state.rules.filter(r => {
        if (keyPrefix && r.key.startsWith(keyPrefix)) return false;
        if (olderThanMs > 0 && r.createdAt < cutoff) return false;
        return true;
      });
      return receipt("attention.purge", { remaining: state.rules.length });
    },
    shouldEmitSpontaneous(alert) {
      rollover();
      const postponed = state.postponed.find(p => p.alert?.sourceId === alert.sourceId && p.until > nowFn());
      if (postponed) return { allow: false, reason: "postponed" };
      const ruleKey = `${alert.kind}:${alert.context ?? "any"}`;
      if (state.rules.some(r => r.key === ruleKey && r.kind === "suppress" && r.hits >= 2)) {
        return { allow: false, reason: "learned_suppress" };
      }
      if (state.emittedToday >= dailyCap) {
        state.batchQueue.push(alert);
        return { allow: false, reason: "batch_digest", queued: true };
      }
      state.emittedToday += 1;
      return { allow: true, receipt: receipt("attention.emit", { cap: dailyCap }) };
    },
    flushBatchDigest() {
      rollover();
      const batch = state.batchQueue.splice(0, state.batchQueue.length);
      return {
        date: state.lastDay,
        alerts: batch,
        receipt: receipt("attention.batch_digest", { count: batch.length })
      };
    }
  };
}