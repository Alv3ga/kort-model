import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../../durable-file.mjs";
import { isSealed, openText, sealText } from "../../seal.mjs";
import { contentContainsAnyNeedle, uniqueNeedles } from "../../privacy/needles.mjs";

const STORE_VERSION = 1;
const SEAL_LABEL = "personal-events";

export const PERSONAL_EVENT_DECISIONS = Object.freeze([
  "remind_tomorrow",
  "suppress",
  "notify_on_change",
  "not_now",
  "mark_relevant",
  "resolve"
]);

function defaultState() {
  return {
    version: STORE_VERSION,
    events: [],
    suppressedKeys: {}
  };
}

function fingerprintEvent(input) {
  const basis = JSON.stringify({
    origin: input.origin ?? "",
    type: input.type ?? "",
    date: input.date ?? "",
    context: input.context ?? "",
    summary: input.summary ?? "",
    proposal: input.proposal ?? ""
  });
  return createHash("sha256").update(basis).digest("hex").slice(0, 16);
}

function eventHaystack(event) {
  return [
    event.summary,
    event.context,
    event.proposal,
    event.origin,
    event.type,
    event.dedupKey,
    JSON.stringify(event.provenance ?? [])
  ].join("\n");
}

/**
 * Kort Events — almacén persistente, idempotente y deduplicado.
 * En perfil sellado escribe AES-256-GCM con la clave del perfil.
 * El modo sintético usa la clave sintética aislada; nunca DPAPI privado.
 */
export async function openPersonalEventStore(options = {}) {
  const dir = options.dir;
  if (!dir) throw new Error("Se requiere dir para el almacén persistente de eventos personales");
  const filePath = path.join(dir, options.filename ?? "personal-events.json");
  const nowFn = options.now ?? (() => Date.now());
  const key = options.key ?? options.seal?.key ?? null;
  const sealed = Boolean(key) || options.sealed === true;
  if (sealed && (!Buffer.isBuffer(key) || key.length !== 32)) {
    throw new Error("El almacén de acontecimientos personales exige la clave del perfil");
  }

  let state = defaultState();

  async function load() {
    try {
      const bytes = await readFile(filePath);
      let raw;
      if (isSealed(bytes)) {
        if (!key) throw new Error("Acontecimientos cifrados sin clave de perfil");
        raw = openText(bytes, key, SEAL_LABEL);
      } else {
        raw = bytes.toString("utf8");
      }
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === STORE_VERSION && Array.isArray(parsed.events)) {
        state = {
          version: STORE_VERSION,
          events: parsed.events,
          suppressedKeys: parsed.suppressedKeys && typeof parsed.suppressedKeys === "object"
            ? parsed.suppressedKeys
            : {}
        };
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      state = defaultState();
    }
  }

  async function save() {
    await mkdir(path.dirname(filePath), { recursive: true });
    const json = `${JSON.stringify(state, null, 2)}\n`;
    const payload = sealed ? sealText(json, key, SEAL_LABEL) : json;
    await writeAtomic(filePath, payload);
  }

  await load();

  function findEvent(idOrKey) {
    return state.events.find((e) => e.id === idOrKey || e.dedupKey === idOrKey) ?? null;
  }

  return {
    filePath,
    sealed,
    async reload() {
      await load();
      return state;
    },
    async recordOrDedup(input) {
      const nowMs = nowFn();
      const nowIso = new Date(nowMs).toISOString();
      const dedupKey = String(input.dedupKey ?? `${input.origin}:${input.type}:${input.date ?? "sin-fecha"}`);
      const fp = fingerprintEvent(input);

      if (state.suppressedKeys[dedupKey]) {
        const existing = state.events.find((e) => e.dedupKey === dedupKey) ?? null;
        return {
          event: existing,
          isNew: false,
          shouldNotify: false,
          suppressed: true,
          reason: state.suppressedKeys[dedupKey].reason ?? "silenciado_por_usuario"
        };
      }

      const existing = state.events.find((e) => e.dedupKey === dedupKey && e.status !== "resolved");
      if (existing) {
        const changed = existing.fingerprint !== fp;
        existing.lastSeenAt = nowIso;
        existing.fingerprint = fp;
        if (input.summary) existing.summary = input.summary;
        if (input.proposal) existing.proposal = input.proposal;
        if (existing.status === "snoozed" && existing.snoozeUntil && Date.parse(existing.snoozeUntil) > nowMs) {
          await save();
          return {
            event: structuredClone(existing),
            isNew: false,
            shouldNotify: false,
            suppressed: false,
            snoozed: true,
            repeatedAlertSuppressed: true
          };
        }
        if (existing.notifyPolicy === "on_change" && !changed) {
          await save();
          return {
            event: structuredClone(existing),
            isNew: false,
            shouldNotify: false,
            suppressed: false,
            repeatedAlertSuppressed: true
          };
        }
        if (changed) {
          existing.emitCount = (existing.emitCount ?? 1) + 1;
          if (existing.status === "snoozed" || existing.status === "deferred") {
            existing.status = "open";
          }
        }
        await save();
        return {
          event: structuredClone(existing),
          isNew: false,
          shouldNotify: changed,
          suppressed: false,
          repeatedAlertSuppressed: !changed
        };
      }

      const event = {
        id: String(input.id ?? `evt-${randomUUID().slice(0, 8)}`),
        origin: String(input.origin ?? "system"),
        type: String(input.type ?? "advisory"),
        date: String(input.date ?? nowIso),
        priority: String(input.priority ?? "medium"),
        context: String(input.context ?? "personal"),
        confidence: Number(input.confidence ?? 0.9),
        expiresAt: input.expiresAt ?? new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
        status: "open",
        availableAction: String(input.availableAction ?? "propose_reorganization"),
        requiredPermission: String(input.requiredPermission ?? "authorize_explicit"),
        dedupKey,
        fingerprint: fp,
        summary: String(input.summary ?? ""),
        proposal: String(input.proposal ?? ""),
        provenance: Array.isArray(input.provenance) ? [...input.provenance] : [],
        dataMode: String(input.dataMode ?? "synthetic_fixture"),
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        emitCount: 1,
        notifyPolicy: "on_change",
        relevant: false,
        snoozeUntil: null,
        userDecision: null
      };
      state.events.push(event);
      await save();
      return {
        event: structuredClone(event),
        isNew: true,
        shouldNotify: true,
        suppressed: false,
        repeatedAlertSuppressed: false
      };
    },
    async suppress(dedupKey, reason = "usuario_pidio_no_avisar") {
      const nowIso = new Date(nowFn()).toISOString();
      state.suppressedKeys[dedupKey] = { at: nowIso, reason };
      const existing = state.events.find((e) => e.dedupKey === dedupKey);
      if (existing) {
        existing.status = "suppressed";
        existing.lastSeenAt = nowIso;
        existing.userDecision = "suppress";
      }
      await save();
      return { ok: true, dedupKey, status: "suppressed" };
    },
    async acknowledge(idOrKey) {
      const existing = findEvent(idOrKey);
      if (!existing) return { ok: false };
      existing.status = "acknowledged";
      existing.lastSeenAt = new Date(nowFn()).toISOString();
      await save();
      return { ok: true, event: structuredClone(existing) };
    },
    async pause(idOrKey) {
      const existing = findEvent(idOrKey);
      if (!existing) return { ok: false };
      existing.status = "paused";
      existing.lastSeenAt = new Date(nowFn()).toISOString();
      existing.userDecision = "pause";
      await save();
      return { ok: true, event: structuredClone(existing) };
    },
    async resume(idOrKey) {
      const existing = findEvent(idOrKey);
      if (!existing) return { ok: false };
      existing.status = "open";
      existing.snoozeUntil = null;
      existing.lastSeenAt = new Date(nowFn()).toISOString();
      existing.userDecision = "resume";
      await save();
      return { ok: true, event: structuredClone(existing) };
    },
    async remove(idOrKey) {
      const existing = findEvent(idOrKey);
      if (!existing) return { ok: false };
      state.events = state.events.filter((event) => event.id !== existing.id);
      await save();
      return { ok: true, id: existing.id, dedupKey: existing.dedupKey };
    },
    async resolve(idOrKey) {
      const existing = findEvent(idOrKey);
      if (!existing) return { ok: false };
      existing.status = "resolved";
      existing.lastSeenAt = new Date(nowFn()).toISOString();
      existing.userDecision = "resolve";
      await save();
      return { ok: true, event: structuredClone(existing) };
    },
    async applyDecision(idOrKey, decision, extra = {}) {
      const kind = String(decision ?? "");
      if (!PERSONAL_EVENT_DECISIONS.includes(kind)) {
        const error = new Error("Decisión de acontecimiento no reconocida");
        error.status = 400;
        throw error;
      }
      const existing = findEvent(idOrKey);
      if (!existing) return { ok: false, reason: "no_encontrado" };
      const nowMs = nowFn();
      const nowIso = new Date(nowMs).toISOString();
      existing.lastSeenAt = nowIso;
      existing.userDecision = kind;
      switch (kind) {
        case "remind_tomorrow": {
          existing.status = "snoozed";
          existing.snoozeUntil = extra.snoozeUntil ?? new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
          break;
        }
        case "suppress": {
          await this.suppress(existing.dedupKey, extra.reason ?? "usuario_pidio_no_avisar");
          return { ok: true, event: structuredClone(findEvent(existing.id)), decision: kind };
        }
        case "notify_on_change": {
          existing.notifyPolicy = "on_change";
          existing.status = existing.status === "suppressed" ? "suppressed" : "acknowledged";
          break;
        }
        case "not_now": {
          existing.status = "deferred";
          existing.snoozeUntil = extra.snoozeUntil ?? new Date(nowMs + 4 * 60 * 60 * 1000).toISOString();
          break;
        }
        case "mark_relevant": {
          existing.relevant = true;
          existing.priority = "high";
          existing.status = existing.status === "resolved" ? "resolved" : "open";
          break;
        }
        case "resolve": {
          existing.status = "resolved";
          break;
        }
        default: {
          const unexpected = kind;
          throw new Error("Decisión no manejada: " + unexpected);
        }
      }
      await save();
      return { ok: true, event: structuredClone(existing), decision: kind };
    },
    listActive(atMs = nowFn()) {
      return state.events
        .filter((e) => {
          if (e.status === "resolved" || e.status === "suppressed" || e.status === "paused") return false;
          if ((e.status === "snoozed" || e.status === "deferred") && e.snoozeUntil) {
            const until = Date.parse(e.snoozeUntil);
            if (Number.isFinite(until) && until > atMs) return false;
          }
          const exp = Date.parse(e.expiresAt);
          if (Number.isFinite(exp) && exp < atMs) return false;
          return true;
        })
        .map((e) => structuredClone(e));
    },
    listAll() {
      return state.events.map((e) => structuredClone(e));
    },
    isSuppressed(dedupKey) {
      return Boolean(state.suppressedKeys[dedupKey]);
    },
    async purgeNeedles(needles = []) {
      const wanted = uniqueNeedles(needles);
      if (wanted.length === 0) return { changed: false, removed: 0 };
      const before = state.events.length;
      const removedKeys = [];
      state.events = state.events.filter((event) => {
        if (contentContainsAnyNeedle(eventHaystack(event), wanted)) {
          removedKeys.push(event.dedupKey);
          return false;
        }
        return true;
      });
      for (const keyName of Object.keys(state.suppressedKeys)) {
        if (removedKeys.includes(keyName) || contentContainsAnyNeedle(keyName, wanted)) {
          delete state.suppressedKeys[keyName];
        }
      }
      const removed = before - state.events.length;
      if (removed > 0 || removedKeys.length > 0) await save();
      return { changed: removed > 0, removed };
    },
    async wipeAll() {
      state = defaultState();
      await save();
      return { changed: true, removed: true };
    }
  };
}
