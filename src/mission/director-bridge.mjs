import { execFile } from "node:child_process";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import { analyzeFounderBridge, consultProjects } from "../founder-bridge.mjs";
import {
  MISSION_STATE,
  createMissionContract,
  sha256Json,
  verifyMissionApproval
} from "./mission-contract.mjs";
import { SENSITIVITY } from "./provider-router.mjs";
import { summarizeMissionCard } from "./kort-mission-runtime.mjs";

const execFileAsync = promisify(execFile);

export const DIRECTOR_STEP = Object.freeze({
  RECOVER_CONTEXT: "recover_context",
  DETECT_PENDING: "detect_pending_task",
  BUILD_ENCARGO: "build_structured_encargo",
  PROPOSE_MISSION: "propose_mission",
  APPROVAL_GATE: "human_approval_gate",
  DELEGATE_FOUNDER: "delegate_via_mission_fol",
  SUPERVISE: "supervise_state_evidence",
  PERSIST_LESSON: "persist_lesson_learned",
  NOTIFY: "prepare_notification"
});

const HANDOFF_REL_PATH = ".kort-director/builder-handoff.json";
const HISTORY_SCHEMA = "kort-director-history-v1";

async function fileExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function atomicWriteJson(filePath, payload) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(payload, null, 2), "utf8");
  await rename(tmp, filePath);
}

async function readHistory(historyPath) {
  try {
    const raw = await readFile(historyPath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return { schema: HISTORY_SCHEMA, lessons: [], decisions: [] };
    }
    throw error;
  }
}

/**
 * Lectura real de git local (branch, SHA, limpieza) sin push ni merge.
 */
export async function readRepoGitSnapshot(repoRoot, execGit = execFileAsync) {
  const root = path.resolve(repoRoot);
  if (!(await fileExists(path.join(root, ".git")))) {
    return { available: false, reason: "no_git_repo" };
  }
  try {
    const branchRes = await execGit("git", ["-C", root, "rev-parse", "--abbrev-ref", "HEAD"], {
      timeout: 8000
    });
    const shaRes = await execGit("git", ["-C", root, "rev-parse", "HEAD"], { timeout: 8000 });
    const statusRes = await execGit("git", ["-C", root, "status", "--porcelain"], { timeout: 8000 });
    const porcelain = String(statusRes.stdout ?? "").trim();
    return {
      available: true,
      branch: String(branchRes.stdout ?? "").trim(),
      headSha: String(shaRes.stdout ?? "").trim(),
      dirty: porcelain.length > 0,
      changedFiles: porcelain ? porcelain.split("\n").slice(0, 20) : []
    };
  } catch (error) {
    return { available: false, reason: error?.message ?? "git_error" };
  }
}

export async function readBuilderHandoff(repoRoot) {
  const filePath = path.join(path.resolve(repoRoot), HANDOFF_REL_PATH);
  if (!(await fileExists(filePath))) {
    return { present: false, path: HANDOFF_REL_PATH, data: null };
  }
  try {
    const raw = await readFile(filePath, "utf8");
    const data = JSON.parse(raw);
    return { present: true, path: HANDOFF_REL_PATH, data };
  } catch {
    return { present: true, path: HANDOFF_REL_PATH, data: null, corrupt: true };
  }
}

export function identifyPendingDirectorTask(context, options = {}) {
  const project = options.project ?? "Kortia";
  const handoff = context.builderHandoff;
  const blockers = context.analysis?.blockers ?? [];

  if (!handoff?.present || handoff.corrupt || !handoff.data) {
    return {
      id: "verify-builder-handoff",
      project,
      summary: "Falta o está corrupto el handoff de Builder; verificar estado antes de continuar.",
      objective:
        `Revisar en solo lectura ${HANDOFF_REL_PATH} (o su ausencia), resumir qué ha hecho Builder en ${project} y enumerar el siguiente hito reversible y verificable.`,
      acceptanceCriteria: [
        "Resumen ejecutivo",
        "Estado del handoff Builder",
        "Siguiente paso concreto y verificable"
      ],
      targetPaths: [HANDOFF_REL_PATH, "src/mission/**", "tests/**"],
      reversible: true,
      verifyHint: "handoff_missing_or_corrupt"
    };
  }

  if (handoff.data.builderCompleted !== true) {
    return {
      id: "close-builder-milestone",
      project,
      summary: `Builder no ha marcado builderCompleted en ${HANDOFF_REL_PATH}.`,
      objective:
        `Inspeccionar ${HANDOFF_REL_PATH}, contrastar notas de Builder (${handoff.data.lastNote ?? "sin nota"}) y proponer el cierre del hito pendiente de forma read-only verificable.`,
      acceptanceCriteria: [
        "Resumen ejecutivo",
        "Estado del handoff Builder",
        "Compuertas fail-closed verificadas"
      ],
      targetPaths: [HANDOFF_REL_PATH, "src/**", "tests/**"],
      reversible: true,
      verifyHint: "builder_not_completed"
    };
  }

  const projectBlockers = blockers.filter(
    (b) => b.project === project || b.project === "Founder" || b.project === "*"
  );
  if (projectBlockers.length > 0) {
    const top = projectBlockers[0];
    return {
      id: `unblock-${top.kind}`,
      project,
      summary: top.summary,
      objective: `Diagnosticar bloqueo '${top.kind}' en ${project} y preparar continuación gobernada por Founder (solo lectura).`,
      acceptanceCriteria: [
        "Resumen ejecutivo",
        "Bloqueos detectados",
        "Compuertas fail-closed verificadas"
      ],
      targetPaths: ["src/**", "tests/**", "docs/**"],
      reversible: true,
      verifyHint: top.kind
    };
  }

  return {
    id: "routine-kortia-health",
    project,
    summary: "Revisión periódica de salud operativa Kortia.",
    objective:
      `Revisión read-only de ${project}: confirmar handoff Builder completo y estado de integración Kort/Founder sin efectos laterales.`,
    acceptanceCriteria: ["Resumen ejecutivo", "Estado del puente Kort-Founder", "Riesgos concretos"],
    targetPaths: ["src/mission/**", "tests/**"],
    reversible: true,
    verifyHint: "routine"
  };
}

export function buildStructuredEncargo(pendingTask, options = {}) {
  const expiresAt =
    options.expiresAt ?? new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const contractInput = {
    objective: pendingTask.objective,
    sensitivity: SENSITIVITY.PUBLIC_AUTHORIZED,
    allowedTools: [
      "codex-cli:read-only-diagnostic",
      "cursor-agent:read-only-diagnostic",
      "ollama-local:read-only-diagnostic"
    ],
    allowedRepos: [options.repoName ?? "Alv3ga/kort-model"],
    allowedPaths: pendingTask.targetPaths,
    allowedEffects: ["read_repo", "write_diagnostic_report_artifact"],
    maxIncrementalCostEur: 0,
    maxRetries: options.maxRetries ?? 1,
    expiresAt,
    requiresApproval: true,
    acceptanceCriteria: {
      minBytes: 120,
      requiredSections: pendingTask.acceptanceCriteria,
      verifyRepoFileRefs: true,
      minRepoFileRefs: 1
    },
    idempotencyKey:
      options.idempotencyKey ??
      `director-${pendingTask.id}-${sha256Json(pendingTask).slice(0, 16)}`
  };
  const contract = createMissionContract(contractInput);
  return {
    encargo: contract,
    pendingTask,
    humanApprovalRequired: true,
    incrementalCostEur: 0
  };
}

export async function gatherDirectorContext({
  repoRoot,
  loadFounder,
  missionRuntime,
  memory,
  execGit
}) {
  const git = await readRepoGitSnapshot(repoRoot, execGit);
  const builderHandoff = await readBuilderHandoff(repoRoot);
  const founderStatus = loadFounder ? await loadFounder() : null;
  const analysis = founderStatus ? analyzeFounderBridge(founderStatus) : null;
  const consult = founderStatus ? consultProjects(founderStatus) : null;
  const missionSnapshot = missionRuntime ? await missionRuntime.listSnapshot() : null;
  const memoryHints = memory
    ? memory.relevant("Kortia Founder Builder misión director", 4, { namespace: "founder" })
    : [];

  return {
    gatheredAt: new Date().toISOString(),
    repoRoot: path.resolve(repoRoot),
    git,
    builderHandoff,
    founderStatus,
    analysis,
    consult,
    missionSnapshot,
    memoryHints
  };
}

function notificationText({ pendingTask, encargo, missionCard, requiresDecision }) {
  const lines = [];
  if (requiresDecision) {
    lines.push("Necesito tu decisión: autoriza el encargo para que Founder continúe.");
    lines.push(`Alcance SHA-256: ${encargo.scopeHash}`);
    lines.push(`Objetivo: ${pendingTask.objective}`);
    lines.push("Di «aprobar misión» cuando quieras que delegue (fail-closed hasta entonces).");
    return lines.join("\n");
  }
  if (missionCard?.completed) {
    lines.push(`Listo: misión ${missionCard.missionId} completada y verificada.`);
    lines.push(`Resumen: ${missionCard.verificationSummary ?? "PASS"}`);
    lines.push(`Handoff Builder: ${pendingTask.verifyHint}`);
    return lines.join("\n");
  }
  lines.push(`Seguimiento misión ${missionCard?.missionId ?? "—"} · estado ${missionCard?.state ?? "desconocido"}.`);
  return lines.join("\n");
}

export function createKortDirectorBridge(options = {}) {
  const dataDir = path.resolve(options.dataDir ?? ".");
  const historyPath = path.join(dataDir, "director-history.json");
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : process.cwd();
  const execGit = options.execGit ?? execFileAsync;

  return {
    dataDir,
    historyPath,
    repoRoot,

    gatherDirectorContext(bindings) {
      return gatherDirectorContext({
        repoRoot: bindings.repoRoot ?? repoRoot,
        loadFounder: bindings.loadFounder,
        missionRuntime: bindings.missionRuntime,
        memory: bindings.memory,
        execGit: bindings.execGit ?? execGit
      });
    },

    identifyPendingDirectorTask,
    buildStructuredEncargo,
    readRepoGitSnapshot: (root) => readRepoGitSnapshot(root ?? repoRoot, execGit),

    async persistLesson(lesson) {
      const history = await readHistory(historyPath);
      const entry = {
        at: new Date().toISOString(),
        ...lesson,
        lessonSha256: sha256Json(lesson)
      };
      history.lessons.push(entry);
      await atomicWriteJson(historyPath, history);
      return entry;
    },

  /**
   * Pasos 1–4: contexto, pendiente, encargo, propuesta (queda en awaiting_approval).
   */
    async assessAndPropose({
      userRequest,
      project = "Kortia",
      loadFounder,
      missionRuntime,
      memory,
      inventory,
      routingRequest
    }) {
      const steps = [];
      const context = await gatherDirectorContext({
        repoRoot,
        loadFounder,
        missionRuntime,
        memory,
        execGit
      });
      steps.push({ step: DIRECTOR_STEP.RECOVER_CONTEXT, ok: true, contextSummary: {
        git: context.git,
        handoff: context.builderHandoff?.present,
        missions: context.missionSnapshot?.missions?.length ?? 0
      }});

      const pendingTask = identifyPendingDirectorTask(context, { project });
      steps.push({ step: DIRECTOR_STEP.DETECT_PENDING, ok: true, pendingTask });

      const { encargo } = buildStructuredEncargo(pendingTask, {
        repoName: options.repoName ?? "Alv3ga/kort-model",
        idempotencyKey: `director-${project}-${pendingTask.id}-${Date.now()}`
      });
      steps.push({ step: DIRECTOR_STEP.BUILD_ENCARGO, ok: true, scopeHash: encargo.scopeHash });

      if (!missionRuntime) {
        const err = new Error("DIRECTOR_UNAVAILABLE: missionRuntime no conectado");
        err.code = "DIRECTOR_UNAVAILABLE";
        throw err;
      }

      const proposed = await missionRuntime.proposeFromContractInput({
        contractInput: {
          objective: encargo.scope.objective,
          sensitivity: encargo.scope.sensitivity,
          allowedTools: encargo.scope.allowedTools,
          allowedRepos: encargo.scope.allowedRepos,
          allowedPaths: encargo.scope.allowedPaths,
          allowedEffects: encargo.scope.allowedEffects,
          maxIncrementalCostEur: 0,
          maxRetries: encargo.scope.maxRetries,
          expiresAt: encargo.scope.expiresAt,
          requiresApproval: true,
          idempotencyKey: encargo.idempotencyKey,
          acceptanceCriteria: encargo.acceptanceCriteria
        },
        routingRequest: routingRequest ?? {
          requiredCapabilities: ["repo_diagnostic"],
          externalAuthorized: true
        }
      });
      steps.push({
        step: DIRECTOR_STEP.PROPOSE_MISSION,
        ok: true,
        missionId: proposed.record.contract.missionId,
        state: proposed.record.state
      });

      steps.push({
        step: DIRECTOR_STEP.APPROVAL_GATE,
        ok: proposed.record.state === MISSION_STATE.AWAITING_APPROVAL,
        failClosed: true
      });

      const missionCard = summarizeMissionCard(proposed.record);
      const text = notificationText({
        pendingTask,
        encargo,
        missionCard,
        requiresDecision: true
      });

      return {
        steps,
        context,
        pendingTask,
        encargo,
        mission: missionCard,
        text,
        userRequest
      };
    },

    assertDispatchBlockedWithoutApproval(missionOrContract) {
      const mission = missionOrContract?.contract
        ? missionOrContract
        : { contract: missionOrContract };
      try {
        verifyMissionApproval(mission.contract, null);
        return { blocked: false };
      } catch (error) {
        return { blocked: true, code: error.code ?? "MISSING_APPROVAL" };
      }
    },

    /**
     * Pasos 5–9 tras aprobación humana explícita.
     */
    async continueAfterApproval({
      missionId,
      approvedBy = "Alberto (director test)",
      missionRuntime,
      memory,
      waitForCompletion = true
    }) {
      const steps = [];
      const launch = await missionRuntime.approveAndLaunch({
        missionId,
        approvedBy
      });
      if (!launch.ok) {
        const err = new Error(launch.text ?? "Aprobación fallida");
        err.code = "DIRECTOR_APPROVAL_FAILED";
        throw err;
      }
      steps.push({
        step: DIRECTOR_STEP.DELEGATE_FOUNDER,
        ok: true,
        missionId: launch.mission?.missionId
      });

      let finalMission = launch.mission;
      if (waitForCompletion && launch.waitForCompletion) {
        finalMission = await launch.waitForCompletion();
      } else if (launch.mission?.missionId) {
        const st = await missionRuntime.statusFromChat({ missionId: launch.mission.missionId });
        finalMission = st.mission;
      }

      steps.push({
        step: DIRECTOR_STEP.SUPERVISE,
        ok: true,
        state: finalMission?.state,
        verificationPassed: finalMission?.verificationPassed
      });

      const lesson = await this.persistLesson({
        type: "director-mission-return",
        missionId: finalMission?.missionId,
        state: finalMission?.state,
        scopeHash: finalMission?.scopeHash,
        folRunId: finalMission?.folRunId,
        verification: finalMission?.verificationSummary
      });
      if (memory?.remember) {
        await memory.remember(
          `Director: misión ${finalMission?.missionId} → ${finalMission?.state}; lección ${lesson.lessonSha256.slice(0, 12)}`,
          "director-bridge",
          { namespace: "founder", lang: "es" }
        );
      }
      steps.push({ step: DIRECTOR_STEP.PERSIST_LESSON, ok: true, lessonSha256: lesson.lessonSha256 });

      const text = notificationText({
        pendingTask: { verifyHint: "post-mission" },
        encargo: { scopeHash: finalMission?.scopeHash },
        missionCard: finalMission,
        requiresDecision: false
      });
      steps.push({ step: DIRECTOR_STEP.NOTIFY, ok: true });

      return { steps, mission: finalMission, lesson, text };
    }
  };
}