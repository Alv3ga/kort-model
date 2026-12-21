import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../durable-file.mjs";
import { AVAILABILITY, PRIVACY_CLASS } from "../mission/provider-inventory.mjs";
import { selectMissionProvider, SENSITIVITY } from "../mission/provider-router.mjs";
import { isSealed, openText, sealText } from "../seal.mjs";

const PERMITTED_INTEGRATION_CHANNELS = Object.freeze({
  kort_local: "local_loopback_ollama_and_tools",
  founder: "local_fol_mailbox_and_git",
  antigravity: "github_issues_prs_and_mcp_ro",
  cursor: "github_prs_and_local_cli",
  grok_build: "github_issues_prs_and_cursor_agent",
  chatgpt: "user_approved_context_pack_or_github"
});

const LEDGER_LABEL = "kort-ai-coordination-ledger";

function normalizeFingerprintPart(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function taskFingerprint({ objective = "", repo = "", scope = "" } = {}) {
  const norm = `${normalizeFingerprintPart(objective)}|${normalizeFingerprintPart(repo)}|${normalizeFingerprintPart(scope)}`;
  return createHash("sha256").update(norm).digest("hex").slice(0, 16);
}

/**
 * Coordinador multi-IA construido SOBRE `selectMissionProvider` (Misión 01) y Founder/FOL.
 * NO crea un orquestador paralelo: delega la selección de proveedor a `provider-router.mjs`,
 * impone local-first en datos privados, evita duplicidades por fingerprint y exige puerta humana
 * antes de cualquier transferencia externa o despacho.
 */
export async function openAiCoordinator({
  dir,
  filename = null,
  seal = null,
  now = () => Date.now()
} = {}) {
  if (!dir) throw new Error("Se requiere dir para ai-coordination-ledger");
  const key = seal?.key ?? null;
  const resolvedName = filename ?? (key ? "ai-coordination-ledger.sealed" : "ai-coordination-ledger.json");
  const filePath = path.join(dir, resolvedName);
  const plaintextPath = path.join(dir, "ai-coordination-ledger.json");

  let state = {
    version: 1,
    tasks: []
  };

  async function loadFrom(target) {
    const bytes = await readFile(target);
    const raw = isSealed(bytes) ? openText(bytes, key, LEDGER_LABEL) : bytes.toString("utf8");
    const parsed = JSON.parse(raw);
    if (parsed && parsed.version === 1 && Array.isArray(parsed.tasks)) {
      state = parsed;
      return true;
    }
    return false;
  }

  async function load() {
    try {
      await loadFrom(filePath);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      if (key && filePath !== plaintextPath) {
        try {
          await loadFrom(plaintextPath);
        } catch (plainError) {
          if (plainError?.code !== "ENOENT") throw plainError;
        }
      }
    }
  }

  async function save() {
    await mkdir(path.dirname(filePath), { recursive: true });
    const json = `${JSON.stringify(state, null, 2)}\n`;
    await writeAtomic(filePath, key ? sealText(json, key, LEDGER_LABEL) : json);
    if (key && filePath !== plaintextPath) {
      await rm(plaintextPath, { force: true }).catch(() => {});
    }
  }

  await load();
  if (key) await save();

  return {
    filePath,
    permittedChannels: PERMITTED_INTEGRATION_CHANNELS,

    /**
     * Evalúa una petición:
     * 1. Deduplicación idempotente (evita ejecutar dos veces el mismo encargo).
     * 2. Privacidad y local-first usando `selectMissionProvider` existente.
     * 3. Genera borrador `founder-delegation-draft-v0` (dispatch: false) si requiere agente externo.
     */
    async planAndRoute(inventory, request = {}) {
      const fp = taskFingerprint(request);
      const existing = state.tasks.find(
        (t) =>
          t.fingerprint === fp &&
          (t.status === "in_progress" ||
            t.status === "completed" ||
            t.status === "draft_pending_approval" ||
            t.status === "ready_local")
      );
      if (existing) {
        return {
          decision: "DEDUP_BLOCKED",
          duplicate: true,
          existingTask: structuredClone(existing),
          reason: `Encargo equivalente ya registrado (${existing.id}, estado=${existing.status}, agente=${existing.assignedAgent}). No se duplica.`
        };
      }

      const sensitivity = request.sensitivity ?? SENSITIVITY.PRIVATE_LOCAL;
      const selection = selectMissionProvider(inventory, {
        sensitivity,
        maxIncrementalCostEur: request.maxIncrementalCostEur ?? 0,
        requiredCapabilities: request.requiredCapabilities ?? [],
        preferredCapabilities: request.preferredCapabilities ?? [],
        preferredProviderId: request.preferredProviderId ?? null,
        externalAuthorized: request.externalAuthorized === true,
        localOnly: request.localOnly === true
      });

      if (selection.decision !== "select" || !selection.selected) {
        return {
          decision: "ABSTAIN",
          duplicate: false,
          selection,
          reason: selection.explanation
        };
      }

      const agent = selection.selected;
      const isExternal = agent.privacyClass === PRIVACY_CLASS.EXTERNAL_AUTHORIZED;
      const nowIso = new Date(now()).toISOString();
      const task = {
        id: `coord-${randomUUID().slice(0, 8)}`,
        fingerprint: fp,
        objective: String(request.objective ?? ""),
        repo: String(request.repo ?? ""),
        scope: String(request.scope ?? ""),
        assignedAgent: agent.id,
        privacyClass: agent.privacyClass,
        integrationChannel: PERMITTED_INTEGRATION_CHANNELS[agent.id] ?? "permitted_api_or_github",
        requiresExternalAuthorization: isExternal,
        status: isExternal ? "draft_pending_approval" : "ready_local",
        founderDraft: isExternal
          ? {
              schema: "founder-delegation-draft-v0",
              dispatch: false,
              targetAgent: agent.id,
              objective: String(request.objective ?? ""),
              repo: String(request.repo ?? ""),
              requiresHumanApproval: true
            }
          : null,
        createdAt: nowIso,
        updatedAt: nowIso,
        evidence: null,
        conclusions: []
      };

      state.tasks.push(task);
      await save();
      return {
        decision: isExternal ? "PROPOSE_EXTERNAL_DELEGATION" : "EXECUTE_LOCALLY",
        duplicate: false,
        task: structuredClone(task),
        selection
      };
    },

    async updateTaskStatus(taskId, { status, evidence = null, conclusions = null, sha = null } = {}) {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) throw new Error(`Tarea no encontrada: ${taskId}`);
      if (status === "completed" && !evidence && !sha) {
        const err = new Error("No se puede marcar una tarea como completed sin evidencia verificable o SHA.");
        err.code = "EVIDENCE_REQUIRED_FOR_COMPLETION";
        throw err;
      }
      if (status) task.status = status;
      if (evidence) task.evidence = evidence;
      if (sha) task.sha = sha;
      if (Array.isArray(conclusions)) task.conclusions = [...conclusions];
      task.updatedAt = new Date(now()).toISOString();
      await save();
      return structuredClone(task);
    },

    /** Supervisión multi-agente: detecta solapamientos de ámbito entre agentes activos */
    superviseAll() {
      const active = state.tasks.filter((t) => t.status === "in_progress" || t.status === "draft_pending_approval");
      const byScope = new Map();
      const overlaps = [];
      for (const t of active) {
        const key = `${t.repo}|${t.scope}`.toLowerCase();
        if (!t.scope) continue;
        const prev = byScope.get(key);
        if (prev && prev.assignedAgent !== t.assignedAgent) {
          overlaps.push({ scope: t.scope, repo: t.repo, agents: [prev.assignedAgent, t.assignedAgent], taskIds: [prev.id, t.id] });
        } else {
          byScope.set(key, t);
        }
      }
      return {
        totalTasks: state.tasks.length,
        activeCount: active.length,
        completedCount: state.tasks.filter((t) => t.status === "completed").length,
        overlaps,
        tasks: state.tasks.map((t) => structuredClone(t))
      };
    },

    /** Incorpora conclusiones verificadas de una tarea completada en ContinuousKnowledgeStore */
    async ingestConclusionsToMemory(taskId, knowledgeStore) {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task || task.status !== "completed") {
        throw new Error(`La tarea ${taskId} debe estar completada con evidencia antes de consolidarla en memoria.`);
      }
      const saved = [];
      for (const conclusion of task.conclusions ?? []) {
        const res = await knowledgeStore.addRecord({
          kind: "experience_lesson",
          topic: task.scope || task.repo || "proyectos",
          value: conclusion,
          source: `agent:${task.assignedAgent}:${task.id}`,
          actor: "user",
          evidence: task.sha ?? task.evidence
        });
        saved.push(res.record);
      }
      return { taskId, savedCount: saved.length, records: saved };
    }
  };
}

export function buildDefaultMultiAgentInventory({ ollamaAvailable = true } = {}) {
  return {
    providers: [
      {
        id: "kort_local",
        privacyClass: PRIVACY_CLASS.LOCAL_ONLY,
        availability: ollamaAvailable ? AVAILABILITY.AVAILABLE : AVAILABILITY.UNAVAILABLE,
        incrementalCostEur: 0,
        capabilities: ["chat", "memory", "rag", "email_readonly", "calendar_readonly", "document_ocr", "academic_uoc", "kortia_local"],
        qualityScore: 85,
        reliabilityScore: 95,
        latencyScore: 92
      },
      {
        id: "antigravity",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        availability: AVAILABILITY.AVAILABLE,
        incrementalCostEur: 0,
        capabilities: ["architecture", "independent_audit", "intelligence_lab", "contracts", "security_audit"],
        qualityScore: 94,
        reliabilityScore: 92,
        latencyScore: 82
      },
      {
        id: "cursor",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        availability: AVAILABILITY.AVAILABLE,
        incrementalCostEur: 0,
        capabilities: ["code_implementation", "windows_physical_test", "tauri_build", "bugfix"],
        qualityScore: 92,
        reliabilityScore: 90,
        latencyScore: 85
      },
      {
        id: "grok_build",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        availability: AVAILABILITY.AVAILABLE,
        incrementalCostEur: 0,
        capabilities: ["code_implementation", "kort_unified", "kort_motion", "ui_integration"],
        qualityScore: 90,
        reliabilityScore: 88,
        latencyScore: 84
      },
      {
        id: "chatgpt",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        availability: AVAILABILITY.AVAILABLE,
        incrementalCostEur: 0,
        capabilities: ["product_direction", "ux_design", "visual_identity", "specification"],
        qualityScore: 93,
        reliabilityScore: 90,
        latencyScore: 84
      }
    ]
  };
}
