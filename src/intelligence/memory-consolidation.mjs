import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../durable-file.mjs";

export const KNOWLEDGE_KINDS = Object.freeze([
  "confirmed_fact",
  "preference",
  "inference",
  "experience_lesson"
]);

const REVOKED_TOMBSTONE_VALUE = "[REVOKED_TOMBSTONE]";

function normalizeText(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value) {
  return normalizeText(value)
    .split(/[^a-z0-9]+/i)
    .filter((w) => w.length >= 4);
}

function similarity(a, b) {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared += 1;
  return shared / Math.min(ta.size, tb.size);
}

function sha256Of(obj) {
  return createHash("sha256").update(JSON.stringify(obj)).digest("hex");
}

/**
 * Motor de aprendizaje continuo, memoria longitudinal E09 y consolidación reversible.
 *
 * Invariantes estrictas:
 * 1. Separa explícitamente confirmed_fact, preference, inference y experience_lesson.
 * 2. Una inferencia del modelo NUNCA puede modificar ni sobrescribir un confirmed_fact.
 * 3. Toda consolidación guarda un snapshot previo y es 100% reversible (rollbackConsolidation).
 * 4. E09: soporta correcciones con historial temporal, bandera explícita `conflict: true`
 *    ante contradicciones, tombstones duros persistentes en `forgetTopic` (0 fugas tras reinicio),
 *    enlaces entidad/documento/evento (`links`) y aislamiento por `scope`.
 */
export async function openContinuousKnowledgeStore({ dir, filename = "continuous-knowledge.json", now = () => Date.now() } = {}) {
  if (!dir) throw new Error("Se requiere dir para continuous-knowledge");
  const filePath = path.join(dir, filename);

  let state = {
    version: 1,
    records: [],
    contradictionProposals: [],
    consolidationHistory: [],
    tombstones: []
  };

  async function load() {
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 1 && Array.isArray(parsed.records)) {
        state = {
          version: 1,
          records: parsed.records,
          contradictionProposals: parsed.contradictionProposals ?? [],
          consolidationHistory: parsed.consolidationHistory ?? [],
          tombstones: parsed.tombstones ?? []
        };
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  async function save() {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeAtomic(filePath, `${JSON.stringify(state, null, 2)}\n`);
  }

  await load();

  return {
    filePath,
    snapshotHash() {
      return sha256Of(state.records);
    },
    listRecords({ kind = null, scope = null, includeArchived = false } = {}) {
      return state.records
        .filter(
          (r) =>
            (includeArchived || r.status === "active") &&
            (!kind || r.kind === kind) &&
            (!scope || r.scope === scope)
        )
        .map((r) => structuredClone(r));
    },
    listContradictionProposals() {
      return state.contradictionProposals.map((p) => structuredClone(p));
    },
    listConsolidationHistory() {
      return state.consolidationHistory.map((h) => ({
        consolidationId: h.consolidationId,
        at: h.at,
        summary: h.summary,
        rolledBack: Boolean(h.rolledBack)
      }));
    },
    listTombstones({ scope = null } = {}) {
      return state.tombstones
        .filter((t) => !scope || t.scope === scope)
        .map((t) => structuredClone(t));
    },
    async addRecord({
      kind,
      topic = "general",
      value,
      source = "user_explicit",
      actor = "user",
      scope = "personal",
      confidence = 1.0,
      expiresAt = null,
      evidence = null,
      links = []
    }) {
      if (!KNOWLEDGE_KINDS.includes(kind)) {
        throw new Error(`Tipo de conocimiento no válido: ${kind}`);
      }
      const nowIso = new Date(now()).toISOString();

      // Invariante: un actor de modelo nunca puede crear ni sobrescribir confirmed_fact
      if (actor === "model" && kind === "confirmed_fact") {
        const err = new Error("El modelo no puede promover inferencias a confirmed_fact sin confirmación humana.");
        err.code = "MODEL_CANNOT_CONFIRM_FACT";
        throw err;
      }

      // Si el modelo registra una inferencia que contradice un confirmed_fact activo del mismo tema y ámbito,
      // se rechaza la mutación silenciosa y se crea una propuesta trazable para revisión humana.
      if (actor === "model" && kind === "inference") {
        const conflictingFact = state.records.find(
          (r) =>
            r.status === "active" &&
            r.kind === "confirmed_fact" &&
            r.topic === topic &&
            r.scope === scope &&
            normalizeText(r.value) !== normalizeText(value)
        );
        if (conflictingFact) {
          const proposal = {
            id: `prop-${randomUUID().slice(0, 8)}`,
            at: nowIso,
            topic,
            scope,
            existingFactId: conflictingFact.id,
            existingValue: conflictingFact.value,
            proposedInference: value,
            status: "pending_human_confirmation",
            reason: "Contradicción detectada frente a confirmed_fact; el modelo no puede sobrescribir hechos confirmados."
          };
          state.contradictionProposals.push(proposal);
          await save();
          return {
            accepted: false,
            mutatedConfirmedFact: false,
            conflict: true,
            proposal: structuredClone(proposal)
          };
        }
      }

      // E09: Detección explícita de conflicto cuando dos sesiones aportan valores distintos para un mismo confirmed_fact
      let conflict = false;
      if (kind === "confirmed_fact") {
        const existingFacts = state.records.filter(
          (r) =>
            r.status === "active" &&
            r.kind === "confirmed_fact" &&
            r.topic === topic &&
            r.scope === scope &&
            normalizeText(r.value) !== normalizeText(value)
        );
        if (existingFacts.length > 0) {
          conflict = true;
          for (const ef of existingFacts) {
            ef.conflict = true;
            ef.updatedAt = nowIso;
          }
          const already = state.contradictionProposals.some(
            (p) => p.topic === topic && (p.scope ?? "personal") === scope && p.status === "pending_human_confirmation"
          );
          if (!already) {
            state.contradictionProposals.push({
              id: `prop-${randomUUID().slice(0, 8)}`,
              at: nowIso,
              topic,
              scope,
              existingFactId: existingFacts[0].id,
              existingValue: existingFacts[0].value,
              proposedInference: String(value ?? "").trim(),
              status: "pending_human_confirmation",
              reason: "Dos hechos confirmados activos con valores distintos sobre el mismo tema requieren confirmación humana."
            });
          }
        }
      }

      const record = {
        id: `know-${randomUUID().slice(0, 8)}`,
        kind,
        topic,
        value: String(value ?? "").trim(),
        source,
        actor,
        scope,
        confidence: Number(confidence),
        expiresAt,
        evidence,
        links: Array.isArray(links) ? [...new Set(links.map((x) => String(x)))] : [],
        conflict,
        status: "active",
        createdAt: nowIso,
        updatedAt: nowIso
      };
      state.records.push(record);
      await save();
      return { accepted: true, mutatedConfirmedFact: false, conflict, record: structuredClone(record) };
    },

    /**
     * E09: Corrección explícita por el usuario sobre un tema (preserva historial temporal y resuelve conflictos previos).
     */
    async correctRecord({
      topic,
      value,
      kind = "confirmed_fact",
      source = "user_correction",
      actor = "user",
      scope = "personal",
      links = [],
      evidence = null
    }) {
      if (!topic) throw new Error("TOPIC_REQUIRED_FOR_CORRECTION");
      if (actor === "model") {
        const err = new Error("El modelo no puede corregir hechos confirmados sin intervención humana.");
        err.code = "MODEL_CANNOT_CONFIRM_FACT";
        throw err;
      }
      const nowIso = new Date(now()).toISOString();
      const newRecord = {
        id: `know-${randomUUID().slice(0, 8)}`,
        kind,
        topic,
        value: String(value ?? "").trim(),
        source,
        actor,
        scope,
        confidence: 1.0,
        expiresAt: null,
        evidence,
        links: Array.isArray(links) ? [...new Set(links.map((x) => String(x)))] : [],
        conflict: false,
        status: "active",
        createdAt: nowIso,
        updatedAt: nowIso
      };

      const supersededIds = [];
      for (const r of state.records) {
        if (r.status === "active" && r.topic === topic && r.scope === scope) {
          r.status = "superseded";
          r.supersededBy = newRecord.id;
          r.conflict = false;
          r.updatedAt = nowIso;
          supersededIds.push(r.id);
        }
      }
      for (const p of state.contradictionProposals) {
        if (p.topic === topic && (p.scope ?? "personal") === scope && p.status === "pending_human_confirmation") {
          p.status = "resolved_by_user_correction";
          p.resolvedAt = nowIso;
        }
      }

      state.records.push(newRecord);
      await save();
      return {
        ok: true,
        record: structuredClone(newRecord),
        supersededIds
      };
    },

    /**
     * E09: Olvido / revocación dura con tombstone persistente (0 fugas tras reinicio).
     */
    async forgetTopic({ topic, scope = "personal", reason = "user_revoked", actor = "user" } = {}) {
      if (!topic) throw new Error("TOPIC_REQUIRED_FOR_FORGET");
      const nowIso = new Date(now()).toISOString();
      let revokedCount = 0;

      for (const r of state.records) {
        if (r.topic === topic && r.scope === scope && r.status !== "revoked") {
          r.status = "revoked";
          r.tombstone = true;
          r.value = REVOKED_TOMBSTONE_VALUE;
          r.links = [];
          r.evidence = null;
          r.conflict = false;
          r.revokedAt = nowIso;
          r.revokedBy = actor;
          r.revokeReason = reason;
          r.updatedAt = nowIso;
          revokedCount += 1;
        }
      }

      for (const p of state.contradictionProposals) {
        if (p.topic === topic && (p.scope ?? "personal") === scope) {
          p.status = "revoked";
          p.existingValue = REVOKED_TOMBSTONE_VALUE;
          p.proposedInference = REVOKED_TOMBSTONE_VALUE;
        }
      }

      const tombstone = {
        id: `tomb-${randomUUID().slice(0, 8)}`,
        topic,
        scope,
        reason,
        actor,
        revokedCount,
        at: nowIso
      };
      state.tombstones.push(tombstone);
      await save();
      return { ok: true, topic, scope, revokedCount, tombstone: structuredClone(tombstone) };
    },

    /**
     * E09: Recuperación longitudinal por tema con aislamiento estricto de scope,
     * detección de conflicto, visibilidad de revocación y línea temporal.
     */
    recallByTopic({ topic, scope = "personal", includeHistory = false } = {}) {
      const matching = state.records.filter((r) => r.topic === topic && r.scope === scope);
      const active = matching
        .filter((r) => r.status === "active")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const revoked =
        active.length === 0 &&
        (matching.some((r) => r.status === "revoked") ||
          state.tombstones.some((t) => t.topic === topic && t.scope === scope));

      if (active.length === 0) {
        return {
          present: false,
          revoked,
          conflict: false,
          activeValue: null,
          activeRecord: null,
          conflictValues: [],
          links: [],
          history: includeHistory
            ? matching.filter((r) => r.status !== "revoked").map((r) => structuredClone(r))
            : []
        };
      }

      const distinctActiveValues = [...new Set(active.map((r) => r.value))];
      const conflict = active.some((r) => r.conflict === true) || distinctActiveValues.length > 1;
      const allLinks = [...new Set(active.flatMap((r) => r.links ?? []))];

      return {
        present: true,
        revoked: false,
        conflict,
        needsHumanConfirmation: conflict,
        activeValue: conflict ? null : active[0].value,
        activeRecord: structuredClone(active[0]),
        conflictValues: conflict ? distinctActiveValues : [],
        links: allLinks,
        history: includeHistory
          ? matching
              .filter((r) => r.status !== "revoked")
              .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
              .map((r) => structuredClone(r))
          : []
      };
    },

    /**
     * E09: Búsqueda por relación entidad/documento/evento respetando aislamiento de scope.
     */
    findByLink(link, { scope = "personal" } = {}) {
      const needle = String(link ?? "").trim();
      if (!needle) return [];
      return state.records
        .filter(
          (r) =>
            r.status === "active" &&
            r.scope === scope &&
            Array.isArray(r.links) &&
            r.links.includes(needle)
        )
        .map((r) => structuredClone(r));
    },

    /**
     * Consolidación periódica local, trazable y 100% reversible:
     * - Deduplica registros idénticos (mismo kind + topic + valor normalizado)
     * - Marca caducados según expiresAt
     * - Marca preferencias antiguas superadas por una preferencia más reciente confirmada por usuario
     * - NUNCA altera ni archiva un confirmed_fact por una inferencia
     */
    async consolidate({ atMs = now() } = {}) {
      const consolidationId = `cons-${randomUUID().slice(0, 8)}`;
      const atIso = new Date(atMs).toISOString();
      const beforeSnapshot = structuredClone(state.records);
      const beforeHash = sha256Of(beforeSnapshot);

      let deduplicated = 0;
      let expired = 0;
      let supersededPreferences = 0;
      let contradictionsFlagged = 0;

      // 1. Caducidad explícita
      for (const rec of state.records) {
        if (rec.status !== "active" || !rec.expiresAt) continue;
        const expMs = Date.parse(rec.expiresAt);
        if (Number.isFinite(expMs) && expMs < atMs) {
          rec.status = "expired";
          rec.updatedAt = atIso;
          expired += 1;
        }
      }

      // 2. Deduplicación exacta (conserva el más reciente)
      const activeNewestFirst = state.records
        .filter((r) => r.status === "active")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const seenExact = new Set();
      for (const rec of activeNewestFirst) {
        const key = `${rec.kind}|${rec.scope}|${rec.topic}|${normalizeText(rec.value)}`;
        if (seenExact.has(key)) {
          rec.status = "deduplicated";
          rec.updatedAt = atIso;
          deduplicated += 1;
        } else {
          seenExact.add(key);
        }
      }

      // 3. Preferencias actualizadas por usuario: la más reciente supera la anterior del mismo topic y scope
      const activePrefsByTopic = new Map();
      for (const rec of state.records
        .filter((r) => r.status === "active" && r.kind === "preference" && r.actor === "user")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
        const topicKey = `${rec.scope}|${rec.topic}`;
        const prev = activePrefsByTopic.get(topicKey);
        const sameExplicitTopic = rec.topic && rec.topic !== "general";
        if (prev && (sameExplicitTopic || similarity(prev.value, rec.value) >= 0.35)) {
          rec.status = "superseded";
          rec.supersededBy = prev.id;
          rec.updatedAt = atIso;
          supersededPreferences += 1;
        } else if (!prev) {
          activePrefsByTopic.set(topicKey, rec);
        }
      }

      // 4. Detección de contradicciones entre confirmed_fact distintos en el mismo tema (solo marcar, nunca borrar)
      const factsByTopic = new Map();
      for (const rec of state.records.filter((r) => r.status === "active" && r.kind === "confirmed_fact")) {
        const topicKey = `${rec.scope}|${rec.topic}`;
        const list = factsByTopic.get(topicKey) ?? [];
        list.push(rec);
        factsByTopic.set(topicKey, list);
      }
      for (const [topicKey, list] of factsByTopic.entries()) {
        const [scope, topic] = topicKey.split("|");
        if (list.length > 1) {
          for (const rec of list) rec.conflict = true;
          const already = state.contradictionProposals.some(
            (p) => p.topic === topic && (p.scope ?? "personal") === scope && p.status === "pending_human_confirmation"
          );
          if (!already) {
            state.contradictionProposals.push({
              id: `prop-${randomUUID().slice(0, 8)}`,
              at: atIso,
              topic,
              scope,
              existingFactId: list[0].id,
              existingValue: list[0].value,
              proposedInference: list[1].value,
              status: "pending_human_confirmation",
              reason: "Dos hechos confirmados activos sobre el mismo tema requieren confirmación humana."
            });
            contradictionsFlagged += 1;
          }
        }
      }

      const afterHash = sha256Of(state.records);
      const summary = { deduplicated, expired, supersededPreferences, contradictionsFlagged };
      state.consolidationHistory.push({
        consolidationId,
        at: atIso,
        beforeHash,
        afterHash,
        beforeSnapshot,
        summary,
        rolledBack: false
      });
      await save();
      return { consolidationId, beforeHash, afterHash, summary };
    },

    async rollbackConsolidation(consolidationId) {
      const entry = state.consolidationHistory.find((h) => h.consolidationId === consolidationId);
      if (!entry) throw new Error(`Consolidación no encontrada: ${consolidationId}`);
      if (entry.rolledBack) return { ok: true, alreadyRolledBack: true, restoredHash: sha256Of(state.records) };
      state.records = structuredClone(entry.beforeSnapshot);
      entry.rolledBack = true;
      entry.rolledBackAt = new Date(now()).toISOString();
      await save();
      return {
        ok: true,
        consolidationId,
        restoredHash: sha256Of(state.records),
        matchesBeforeHash: sha256Of(state.records) === entry.beforeHash
      };
    }
  };
}
