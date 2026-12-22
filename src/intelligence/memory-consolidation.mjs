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
 * Motor de aprendizaje continuo y consolidación reversible (Fase 2 · Misión 2).
 *
 * Invariantes estrictas:
 * 1. Separa explícitamente confirmed_fact, preference, inference y experience_lesson.
 * 2. Una inferencia del modelo NUNCA puede modificar ni sobrescribir un confirmed_fact.
 * 3. Toda consolidación guarda un snapshot previo y es 100% reversible (rollbackConsolidation).
 */
export async function openContinuousKnowledgeStore({ dir, filename = "continuous-knowledge.json", now = () => Date.now() } = {}) {
  if (!dir) throw new Error("Se requiere dir para continuous-knowledge");
  const filePath = path.join(dir, filename);

  let state = {
    version: 1,
    records: [],
    contradictionProposals: [],
    consolidationHistory: []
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
          consolidationHistory: parsed.consolidationHistory ?? []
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
    listRecords({ kind = null, includeArchived = false } = {}) {
      return state.records
        .filter((r) => (includeArchived || r.status === "active") && (!kind || r.kind === kind))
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
    async addRecord({
      kind,
      topic = "general",
      value,
      source = "user_explicit",
      actor = "user",
      scope = "personal",
      confidence = 1.0,
      expiresAt = null,
      evidence = null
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

      // Si el modelo registra una inferencia que contradice un confirmed_fact activo del mismo tema,
      // se rechaza la mutación silenciosa y se crea una propuesta trazable para revisión humana.
      if (actor === "model" && kind === "inference") {
        const conflictingFact = state.records.find(
          (r) =>
            r.status === "active" &&
            r.kind === "confirmed_fact" &&
            r.topic === topic &&
            normalizeText(r.value) !== normalizeText(value)
        );
        if (conflictingFact) {
          const proposal = {
            id: `prop-${randomUUID().slice(0, 8)}`,
            at: nowIso,
            topic,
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
            proposal: structuredClone(proposal)
          };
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
        status: "active",
        createdAt: nowIso,
        updatedAt: nowIso
      };
      state.records.push(record);
      await save();
      return { accepted: true, mutatedConfirmedFact: false, record: structuredClone(record) };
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
        const key = `${rec.kind}|${rec.topic}|${normalizeText(rec.value)}`;
        if (seenExact.has(key)) {
          rec.status = "deduplicated";
          rec.updatedAt = atIso;
          deduplicated += 1;
        } else {
          seenExact.add(key);
        }
      }

      // 3. Preferencias actualizadas por usuario: la más reciente supera la anterior del mismo topic
      const activePrefsByTopic = new Map();
      for (const rec of state.records
        .filter((r) => r.status === "active" && r.kind === "preference" && r.actor === "user")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
        const prev = activePrefsByTopic.get(rec.topic);
        const sameExplicitTopic = rec.topic && rec.topic !== "general";
        if (prev && (sameExplicitTopic || similarity(prev.value, rec.value) >= 0.35)) {
          rec.status = "superseded";
          rec.supersededBy = prev.id;
          rec.updatedAt = atIso;
          supersededPreferences += 1;
        } else if (!prev) {
          activePrefsByTopic.set(rec.topic, rec);
        }
      }

      // 4. Detección de contradicciones entre confirmed_fact distintos en el mismo tema (solo marcar, nunca borrar)
      const factsByTopic = new Map();
      for (const rec of state.records.filter((r) => r.status === "active" && r.kind === "confirmed_fact")) {
        const list = factsByTopic.get(rec.topic) ?? [];
        list.push(rec);
        factsByTopic.set(rec.topic, list);
      }
      for (const [topic, list] of factsByTopic.entries()) {
        if (list.length > 1) {
          const already = state.contradictionProposals.some(
            (p) => p.topic === topic && p.status === "pending_human_confirmation"
          );
          if (!already) {
            state.contradictionProposals.push({
              id: `prop-${randomUUID().slice(0, 8)}`,
              at: atIso,
              topic,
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
