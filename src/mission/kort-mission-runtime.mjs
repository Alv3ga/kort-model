import { access, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  HUMAN_APPROVAL_SOURCE,
  MISSION_STATE,
  SENSITIVITY,
  createCodexCliAdapter,
  createCursorAgentAdapter,
  createFolAuthority,
  createMissionOrchestrator,
  createOllamaLocalAdapter,
  discoverFolAuthority,
  discoverProviderInventory
} from "./index.mjs";

async function hasGitDir(dir) {
  if (!dir) return false;
  try {
    await access(path.join(dir, ".git"));
    return true;
  } catch {
    return false;
  }
}

export async function resolveAuthorizedRepoRoot(options = {}) {
  const env = options.env ?? process.env;
  const home = os.homedir();
  const candidates = [
    options.repoRoot,
    env.KORT_MISSION_REPO,
    path.join(home, ".gemini", "antigravity", "scratch", "kort-model"),
    path.join(home, "Proyectos", "kort-model")
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (await hasGitDir(candidate)) return path.resolve(candidate);
  }
  return options.repoRoot ? path.resolve(options.repoRoot) : process.cwd();
}

function buildMissionPrompt(objective) {
  return [
    "Tarea de diagnóstico técnico de SOLO LECTURA sobre el repositorio público Alv3ga/kort-model.",
    `Objetivo solicitado por Alberto desde Kort: ${objective}`,
    "NO modifiques ningún archivo del repositorio, NO ejecutes git push/merge ni comandos de escritura.",
    "Inspecciona los archivos relevantes del puente Kort/Founder y de misiones (por ejemplo src/founder-bridge.mjs, src/founder-structured.mjs, src/jobs/kort-jobs.mjs, src/mission/mission-orchestrator.mjs, src/mission/fol-authority.mjs).",
    "Produce un informe técnico reproducible y conciso en Markdown con las secciones exactas:",
    "1. ## Resumen ejecutivo",
    "2. ## Estado del puente Kort-Founder",
    "3. ## Compuertas fail-closed verificadas",
    "4. ## Riesgos o huecos concretos observados",
    "Cita únicamente rutas reales presentes en el repositorio y hechos verificables."
  ].join("\n");
}

function trimAtWordBoundary(text, maxLen = 260) {
  const clean = String(text ?? "").trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > 80 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

async function extractExecutiveExcerpt(artifactPath) {
  if (!artifactPath) return "";
  try {
    const raw = await readFile(artifactPath, "utf8");
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
    return trimAtWordBoundary(lines.slice(0, 2).join(" "), 260);
  } catch {
    return "";
  }
}

/**
 * Classifies mission privacy and specialization needs from natural user request
 * so Kort selects the right provider automatically without forcing the user to pick CLIs.
 */
export function classifyMissionNeed(objective) {
  const text = String(objective ?? "");
  const isPrivate =
    /\b(privad[oa]s?|personal(?:es)?|fiscal(?:es)?|patrimoni\w*|facturas?|irpf|iva|bancos?|bancari[oa]s?|iban|wealthos|renta|n[oó]minas?|correos?|gmail)\b/i.test(
      text
    );
  if (isPrivate) {
    return {
      sensitivity: SENSITIVITY.PRIVATE_LOCAL,
      externalAuthorized: false,
      requiredCapabilities: ["private_analysis"],
      preferredCapabilities: ["private_analysis"],
      preferredProviderId: null,
      needLabel: "privado_local"
    };
  }

  let preferredProviderId = null;
  if (/\b(cursor(?:\s+build)?|grok\s+build)\b/i.test(text)) {
    preferredProviderId = "cursor-agent";
  } else if (/\bcodex\b/i.test(text)) {
    preferredProviderId = "codex-cli";
  } else if (/\b(ollama|en local|solo local)\b/i.test(text)) {
    preferredProviderId = "ollama-local";
  }

  const isUiOrPlan =
    /\b(ui|ux|interfaz|ventana|escritorio|desktop|visual|animaci[oó]n|componente|dise[ñn]o|planifica)\b/i.test(
      text
    );
  const isAuditOrBridge =
    /\b(puente|founder|fol|auditor[ií]a|seguridad|arquitectura|fail-closed|contrato|diagn[oó]stic)\b/i.test(
      text
    );

  if (isUiOrPlan && !isAuditOrBridge) {
    return {
      sensitivity: SENSITIVITY.PUBLIC_AUTHORIZED,
      externalAuthorized: true,
      requiredCapabilities: ["repo_diagnostic"],
      preferredCapabilities: ["ui_build", "workspace_planning"],
      preferredProviderId,
      needLabel: "ui_escritorio"
    };
  }

  return {
    sensitivity: SENSITIVITY.PUBLIC_AUTHORIZED,
    externalAuthorized: true,
    requiredCapabilities: ["repo_diagnostic"],
    preferredCapabilities: ["architecture_diagnostic", "security_audit"],
    preferredProviderId,
    needLabel: "diagnostico_arquitectura"
  };
}

export function summarizeMissionCard(record, extra = {}) {
  if (!record) return null;
  const c = record.contract;
  const state = record.state;
  const awaitingApproval = state === MISSION_STATE.AWAITING_APPROVAL;
  const inProgress = [
    MISSION_STATE.APPROVED,
    MISSION_STATE.DISPATCHED,
    MISSION_STATE.ACKNOWLEDGED,
    MISSION_STATE.VERIFYING
  ].includes(state);

  return {
    missionId: c.missionId,
    objective: c.scope.objective,
    state,
    awaitingApproval,
    inProgress,
    completed: state === MISSION_STATE.COMPLETED,
    failed: state === MISSION_STATE.FAILED || state === MISSION_STATE.BLOCKED,
    provider: record.routing?.selected?.id ?? null,
    providerExplanation: record.routing?.explanation ?? "",
    incrementalCostEur: record.cost?.incrementalCostEur ?? 0,
    repo: c.scope.allowedRepos?.[0] ?? "Alv3ga/kort-model",
    scopeHash: c.scopeHash,
    folRunId: record.fol?.runId ?? null,
    folPhase: record.fol?.phase ?? null,
    folStatus: record.fol?.status ?? null,
    folVerifiedByCli: Boolean(record.fol?.verifiedByFolCli),
    ackId: record.ack?.ackId ?? null,
    ackDurationMs: record.ack?.durationMs ?? null,
    executionMode: record.lastDispatch?.executionMode ?? null,
    artifactPath: record.artifact?.path ?? null,
    artifactSha256: record.artifact?.sha256 ?? null,
    verificationPassed: record.verification?.passed ?? null,
    verificationSummary: record.verification?.summary ?? null,
    updatedAt: record.updatedAt,
    ...extra
  };
}

/**
 * Stateful conversational mission runtime embedded inside Kort (`scripts/kort.mjs --serve`).
 * Bridges Kort chat -> real FOL governance authority -> real eligible agent -> verified return to Kort.
 */
export async function createKortMissionRuntime(options = {}) {
  const dataDir = path.resolve(options.dataDir);
  const repoRoot = await resolveAuthorizedRepoRoot(options);
  const memory = options.memory ?? null;
  const session = options.session ?? null;
  const env = options.env ?? process.env;
  const requireFolAuthority = options.requireFolAuthority ?? false;

  const folInfo = await discoverFolAuthority({
    folRepo: options.folRepo,
    pythonBin: options.pythonBin,
    env
  });
  const folAuthority =
    options.folAuthority ??
    (folInfo.available
      ? await createFolAuthority({ discovered: folInfo, dataDir })
      : { info: folInfo });

  const inFlightPromises = new Map();
  let lastInventory = null;
  let orchestrator = null;

  async function ensureOrchestrator() {
    if (orchestrator) return orchestrator;
    lastInventory = options.inventory ?? (await discoverProviderInventory());
    const codexProv = lastInventory.providers.find((p) => p.id === "codex-cli");
    const cursorProv = lastInventory.providers.find((p) => p.id === "cursor-agent");
    const adapters = options.adapters ?? {
      "codex-cli": createCodexCliAdapter({
        binary: codexProv?.evidence?.binary ?? undefined,
        reasoningEffort: "low",
        timeoutMs: 180000
      }),
      "cursor-agent": createCursorAgentAdapter({
        binary: cursorProv?.evidence?.binary ?? undefined,
        timeoutMs: 180000
      }),
      "ollama-local": createOllamaLocalAdapter({
        model: "qwen3.5:4b",
        timeoutMs: 120000
      })
    };
    orchestrator = await createMissionOrchestrator({
      dataDir,
      preferSqlite: true,
      adapters,
      folAuthority,
      requireFolAuthority
    });
    return orchestrator;
  }

  async function latestMission(filterFn = null) {
    const orch = await ensureOrchestrator();
    const list = await orch.listMissions();
    list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return filterFn ? list.find(filterFn) ?? null : list[0] ?? null;
  }

  async function resolveMission(missionId, filterFn = null) {
    const orch = await ensureOrchestrator();
    if (missionId) {
      return orch.getMission(missionId);
    }
    return latestMission(filterFn);
  }

  async function formatStatusText(record) {
    if (!record) return "No hay ninguna misión registrada todavía.";
    const card = summarizeMissionCard(record);
    if (record.state === MISSION_STATE.AWAITING_APPROVAL) {
      return [
        `Propuesta lista (${card.missionId}) · pendiente de tu autorización.`,
        `Objetivo: ${card.objective}`,
        `Agente elegido: ${card.provider} (coste 0 €, solo lectura en ${card.repo}).`,
        `Gobernanza FOL: ${folAuthority.info.available ? "activa (real)" : "no disponible en este host"}.`,
        `Alcance SHA-256: ${card.scopeHash.slice(0, 12)}…`,
        `Pulsa «Autorizar misión» o escribe «aprobar misión ${card.missionId}» (o «cancelar misión»).`
      ].join("\n");
    }
    if (card.inProgress) {
      const stage =
        record.state === MISSION_STATE.DISPATCHED
          ? "despachada al agente real"
          : record.state === MISSION_STATE.ACKNOWLEDGED
            ? `acuse recibido (${card.ackId})`
            : record.state === MISSION_STATE.VERIFYING
              ? "verificando artefacto"
              : "iniciando en Founder/FOL";
      const folPart = card.folRunId ? ` · FOL ${card.folRunId.slice(0, 10)}…` : "";
      return `Misión ${card.missionId} en curso (${stage}) con ${card.provider}${folPart}. Te avisaré aquí en cuanto termine.`;
    }
    if (record.state === MISSION_STATE.COMPLETED) {
      const excerpt = await extractExecutiveExcerpt(card.artifactPath);
      return [
        `Misión ${card.missionId} COMPLETADA y verificada (${card.verificationSummary ?? "PASS"}).`,
        `Agente real: ${card.provider} · Acuse: ${card.ackId} · Coste: ${card.incrementalCostEur} €`,
        card.folRunId
          ? `FOL: ${card.folRunId} (${card.folStatus}, verificado CLI=${card.folVerifiedByCli ? "SI" : "NO"})`
          : "FOL: modo standalone",
        excerpt ? `Resumen: ${excerpt}` : "",
        card.artifactSha256 ? `Evidencia SHA-256: ${card.artifactSha256.slice(0, 16)}…` : ""
      ]
        .filter(Boolean)
        .join("\n");
    }
    if (record.state === MISSION_STATE.ABSTAINED) {
      return `Misión ${card.missionId} abstención honesta: ${record.routing?.explanation ?? "sin proveedor elegible"}.`;
    }
    if (record.state === MISSION_STATE.CANCELLED) {
      return `Misión ${card.missionId} cancelada. No se ha despachado ningún agente.`;
    }
    const lastErr = record.attempts?.[record.attempts.length - 1]?.error?.message;
    return [
      `Misión ${card.missionId} en estado ${record.state.toUpperCase()}.`,
      card.verificationSummary ?? lastErr ?? "Revisa el registro local de Founder/FOL."
    ].join("\n");
  }

  return {
    repoRoot,
    folInfo: folAuthority.info,

    async listSnapshot() {
      const orch = await ensureOrchestrator();
      const missions = await orch.listMissions();
      missions.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      const cards = await Promise.all(
        missions.slice(0, 10).map(async (m) =>
          summarizeMissionCard(m, {
            displayText: await formatStatusText(m)
          })
        )
      );
      const active =
        cards.find((m) => m.awaitingApproval || m.inProgress) ?? null;
      return {
        folAvailable: Boolean(folAuthority.info?.available),
        folMode: folAuthority.info?.mode ?? "unavailable",
        active,
        latest: cards[0] ?? null,
        missions: cards
      };
    },

    async proposeFromContractInput({ contractInput, routingRequest = {} }) {
      const orch = await ensureOrchestrator();
      const inventory = options.inventory ?? (await discoverProviderInventory());
      lastInventory = inventory;
      const { mission } = await orch.proposeMission({
        contractInput,
        inventory,
        routingRequest
      });
      const text = await formatStatusText(mission);
      return {
        text,
        mission: summarizeMissionCard(mission, { displayText: text }),
        record: mission
      };
    },

    async proposeFromChat(objectiveText) {
      const orch = await ensureOrchestrator();
      const objective = String(objectiveText ?? "").trim()
        || "Diagnóstico read-only del puente Kort/Founder en Alv3ga/kort-model";
      const need = classifyMissionNeed(objective);
      const inventory = options.inventory ?? (await discoverProviderInventory());
      lastInventory = inventory;
      const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

      const { mission } = await orch.proposeMission({
        contractInput: {
          objective,
          sensitivity: need.sensitivity,
          allowedTools: [
            "codex-cli:read-only-diagnostic",
            "cursor-agent:read-only-diagnostic",
            "ollama-local:read-only-diagnostic"
          ],
          allowedRepos: ["Alv3ga/kort-model"],
          allowedPaths: ["src/**", "tests/**", "scripts/**", "docs/**"],
          allowedEffects: ["read_repo", "write_diagnostic_report_artifact"],
          maxIncrementalCostEur: 0,
          maxRetries: 1,
          expiresAt,
          requiresApproval: true,
          idempotencyKey: `chat-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
          acceptanceCriteria: {
            minBytes: 200,
            requiredSections: [
              "Resumen ejecutivo",
              "Estado del puente Kort-Founder",
              "Compuertas fail-closed verificadas"
            ],
            verifyRepoFileRefs: true,
            minRepoFileRefs: 2
          }
        },
        inventory,
        routingRequest: {
          requiredCapabilities: need.requiredCapabilities,
          preferredCapabilities: need.preferredCapabilities,
          externalAuthorized: need.externalAuthorized,
          preferredProviderId: options.preferredProviderId ?? need.preferredProviderId ?? null
        }
      });

      const text = await formatStatusText(mission);
      return {
        text,
        mission: summarizeMissionCard(mission, { displayText: text })
      };
    },

    async approveAndLaunch({ missionId = null, approvedBy = "Alberto (Kort Desktop)" } = {}) {
      const orch = await ensureOrchestrator();
      const target = await resolveMission(
        missionId,
        (m) => m.state === MISSION_STATE.AWAITING_APPROVAL
      );
      if (!target) {
        return {
          ok: false,
          text: "No hay ninguna misión pendiente de autorización.",
          mission: null
        };
      }
      if (target.state !== MISSION_STATE.AWAITING_APPROVAL) {
        const text = await formatStatusText(target);
        return {
          ok: false,
          text: `La misión ${target.contract.missionId} ya está en estado ${target.state}.\n${text}`,
          mission: summarizeMissionCard(target, { displayText: text })
        };
      }

      const id = target.contract.missionId;
      const approved = await orch.approveMission(id, {
        source: HUMAN_APPROVAL_SOURCE,
        approvedBy,
        approvedAt: new Date().toISOString(),
        scopeHash: target.contract.scopeHash,
        expiresAt: target.contract.scope.expiresAt
      });

      const selectedId = approved.routing.selected.id;
      const runPromise = (async () => {
        try {
          const result = await orch.dispatchMission(id, {
            tool: `${selectedId}:read-only-diagnostic`,
            repo: "Alv3ga/kort-model",
            repoRoot,
            targetPaths: [
              "src/founder-bridge.mjs",
              "src/founder-structured.mjs",
              "src/jobs/kort-jobs.mjs",
              "src/mission/mission-orchestrator.mjs",
              "src/mission/fol-authority.mjs"
            ],
            requestedEffects: ["read_repo", "write_diagnostic_report_artifact"],
            prompt: buildMissionPrompt(approved.contract.scope.objective)
          });
          if (memory) {
            await memory.remember(
              `Misión ${id} (${result.mission.state}): FOL=${result.mission.fol?.runId ?? "standalone"}, proveedor=${selectedId}, ack=${result.mission.ack?.ackId ?? "none"}, sha256=${result.mission.artifact?.sha256 ?? "none"}`,
              "founder-mission-return",
              { namespace: "founder", lang: "es" }
            );
          }
          if (session) {
            const summaryText = await formatStatusText(result.mission);
            await session.add("assistant", summaryText);
          }
          return result.mission;
        } catch (err) {
          if (session) {
            await session.add("assistant", `Error ejecutando misión ${id}: ${err.message}`);
          }
          throw err;
        } finally {
          inFlightPromises.delete(id);
        }
      })();

      inFlightPromises.set(id, runPromise);
      // Avoid unhandled rejection when running asynchronously in server mode
      runPromise.catch(() => {});

      const text = await formatStatusText(approved);
      return {
        ok: true,
        text,
        mission: summarizeMissionCard(approved, { displayText: text }),
        waitForCompletion: () => runPromise
      };
    },

    async cancelMission({ missionId = null, reason = "human_cancel_from_kort" } = {}) {
      const orch = await ensureOrchestrator();
      const target = await resolveMission(
        missionId,
        (m) => m.state === MISSION_STATE.AWAITING_APPROVAL || m.state === MISSION_STATE.PAUSED
      );
      if (!target) {
        return { ok: false, text: "No hay ninguna misión cancelable pendiente.", mission: null };
      }
      const cancelled = await orch.cancelMission(target.contract.missionId, reason);
      const text = await formatStatusText(cancelled);
      return {
        ok: true,
        text,
        mission: summarizeMissionCard(cancelled, { displayText: text })
      };
    },

    async statusFromChat({ missionId = null } = {}) {
      const target = await resolveMission(missionId);
      const text = await formatStatusText(target);
      return {
        text,
        mission: target ? summarizeMissionCard(target, { displayText: text }) : null
      };
    },

    close() {
      orchestrator?.close();
    }
  };
}
