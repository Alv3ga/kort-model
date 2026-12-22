import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../../durable-file.mjs";

const STORE_VERSION = 1;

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

/**
 * Kort Events — almacén persistente, idempotente y deduplicado de acontecimientos
 * y seguimientos entre reinicios de Kort y de Windows.
 */
export async function openPersonalEventStore(options = {}) {
  const dir = options.dir;
  if (!dir) throw new Error("Se requiere dir para el almacén persistente de eventos personales");
  const filePath = path.join(dir, options.filename ?? "personal-events.json");
  const nowFn = options.now ?? (() => Date.now());

  let state = defaultState();

  async function load() {
    try {
      const raw = await readFile(filePath, "utf8");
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
    await writeAtomic(filePath, `${JSON.stringify(state, null, 2)}\n`);
  }

  await load();

  return {
    filePath,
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
        if (changed) {
          existing.emitCount = (existing.emitCount ?? 1) + 1;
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
        emitCount: 1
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
      }
      await save();
      return { ok: true, dedupKey, status: "suppressed" };
    },
    async acknowledge(idOrKey) {
      const existing = state.events.find((e) => e.id === idOrKey || e.dedupKey === idOrKey);
      if (!existing) return { ok: false };
      existing.status = "acknowledged";
      existing.lastSeenAt = new Date(nowFn()).toISOString();
      await save();
      return { ok: true, event: structuredClone(existing) };
    },
    async resolve(idOrKey) {
      const existing = state.events.find((e) => e.id === idOrKey || e.dedupKey === idOrKey);
      if (!existing) return { ok: false };
      existing.status = "resolved";
      existing.lastSeenAt = new Date(nowFn()).toISOString();
      await save();
      return { ok: true, event: structuredClone(existing) };
    },
    listActive(atMs = nowFn()) {
      return state.events
        .filter((e) => {
          if (e.status === "resolved" || e.status === "suppressed") return false;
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
    }
  };
}
