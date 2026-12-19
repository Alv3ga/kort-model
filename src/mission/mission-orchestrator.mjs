import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createKortJobsEngine } from "../jobs/kort-jobs.mjs";
import { ACK_NOTE } from "../founder-status.mjs";
import { verifyMissionArtifact } from "./artifact-verifier.mjs";
import {
  MISSION_STATE,
  assertNoSensitiveDataLeak,
  assertWithinMissionScope,
  createMissionContract,
  sha256Json,
  verifyMissionApproval
} from "./mission-contract.mjs";
import { selectMissionProvider } from "./provider-router.mjs";

const TRANSIENT_FS_CODES = new Set(["EPERM", "EACCES", "EBUSY", "EEXIST"]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientFsError(error) {
  return TRANSIENT_FS_CODES.has(error?.code);
}

async function replaceFile(tmp, filePath) {
  let lastError = null;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      await rename(tmp, filePath);
      return;
    } catch (error) {
      lastError = error;
      if (!isTransientFsError(error) || attempt === 9) break;
      await sleep(12 * (attempt + 1));
    }
  }
  await rm(tmp, { force: true }).catch(() => {});
  throw lastError;
}

async function atomicWriteJson(filePath, payload) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(payload, null, 2), "utf8");
  await replaceFile(tmp, filePath);
}

async function readLedger(ledgerPath) {
  let lastError = null;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      const raw = await readFile(ledgerPath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        throw new Error("Ledger de misiones corrupto (fail-closed)");
      }
      return {
        schema: parsed.schema ?? "kort-mission-ledger-v1",
        missions: parsed.missions ?? {},
        byIdempotencyKey: parsed.byIdempotencyKey ?? {}
      };
    } catch (error) {
      lastError = error;
      if (error?.code === "ENOENT") {
        return { schema: "kort-mission-ledger-v1", missions: {}, byIdempotencyKey: {} };
      }
      const retryable = isTransientFsError(error) || error instanceof SyntaxError;
      if (!retryable || attempt === 9) break;
      await sleep(12 * (attempt + 1));
    }
  }
  throw lastError;
}

function buildFolEvidenceEnvelope(record, repoName) {
  return {
    schema: "fol-mission-evidence-v1",
    governanceAuthority: "FOL",
    folRunId: record.fol?.runId ?? null,
    folAuthorityMode: record.fol?.authorityMode ?? "standalone",
    missionId: record.contract.missionId,
    jobId: record.kortJobId,
    repository: repoName,
    providerId: record.routing?.selected?.id ?? null,
    executionMode: record.lastDispatch?.executionMode ?? null,
    ack: record.ack ?? null,
    artifact: record.artifact
      ? { path: record.artifact.path, sha256: record.artifact.sha256, bytes: record.artifact.bytes }
      : null,
    verification: record.verification ?? null,
    incrementalCostEur: record.cost?.incrementalCostEur ?? 0,
    finalStatus: record.state === MISSION_STATE.COMPLETED || record.verification?.passed ? "PASS" : "FAIL",
    recordedAt: record.updatedAt
  };
}

/**
 * Operational Founder/FOL Mission Orchestrator.
 * Reuses `kort_jobs` (src/jobs/kort-jobs.mjs) for durable job state & SHA-256 receipts,
 * keeps FOL as single governance authority, and enforces fail-closed scope/approval/evidence gates.
 */
export async function createMissionOrchestrator(options = {}) {
  const dataDir = path.resolve(options.dataDir ?? ".");
  const ledgerPath = path.join(dataDir, "mission-ledger.json");
  const artifactsDir = path.join(dataDir, "artifacts");
  const jobsEngine =
    options.jobsEngine ??
    (await createKortJobsEngine({
      dbPath: path.join(dataDir, options.preferSqlite ? "kort-jobs.sqlite" : "kort-jobs.json"),
      preferSqlite: Boolean(options.preferSqlite)
    }));
  const adapters = new Map(Object.entries(options.adapters ?? {}));
  const folAuthority = options.folAuthority ?? null;
  const requireFolAuthority = options.requireFolAuthority === true;
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
  const nowFn = options.now ?? (() => Date.now());
  let ledgerChain = Promise.resolve();
  const withLedger = (work) => {
    const run = ledgerChain.then(work, work);
    ledgerChain = run.then(
      () => {},
      () => {}
    );
    return run;
  };

  function addReceipt(record, fromState, toState, detail = {}) {
    const body = {
      missionId: record.contract.missionId,
      fromState,
      toState,
      detail,
      at: new Date(nowFn()).toISOString()
    };
    const receipt = { ...body, sha256: sha256Json(body) };
    record.receipts.push(receipt);
    return receipt;
  }

  async function loadAll() {
    return withLedger(() => readLedger(ledgerPath));
  }

  async function saveAll(ledger) {
    await withLedger(() => atomicWriteJson(ledgerPath, ledger));
  }

  async function getMission(missionId) {
    const ledger = await loadAll();
    return ledger.missions[missionId] ?? null;
  }

  async function listMissions() {
    const ledger = await loadAll();
    return Object.values(ledger.missions);
  }

  /**
   * Step 1 (Kort): Propose mission, perform explainable privacy-first routing,
   * and halt at awaiting_approval (or abstained if no eligible provider).
   */
  async function proposeMission({ contractInput, inventory, routingRequest = {} }) {
    const contract = createMissionContract({
      ...contractInput,
      createdAt: new Date(nowFn()).toISOString()
    });
    const ledger = await loadAll();

    // Idempotent proposal: if already exists for idempotencyKey, return existing without duplicating.
    const existingId = ledger.byIdempotencyKey[contract.idempotencyKey];
    if (existingId && ledger.missions[existingId]) {
      return { deduplicated: true, mission: ledger.missions[existingId] };
    }

    const routing = selectMissionProvider(inventory, {
      sensitivity: contract.scope.sensitivity,
      maxIncrementalCostEur: contract.scope.maxIncrementalCostEur,
      requiredCapabilities: routingRequest.requiredCapabilities ?? ["repo_diagnostic"],
      externalAuthorized: routingRequest.externalAuthorized === true,
      preferredProviderId: routingRequest.preferredProviderId ?? null,
      allowedProviderIds: routingRequest.allowedProviderIds ?? null
    });

    const job = await jobsEngine.createJob(`mission:${contract.missionId}`, {
      missionId: contract.missionId,
      objective: contract.scope.objective,
      scopeHash: contract.scopeHash
    });

    const initialState =
      routing.decision === "abstain"
        ? MISSION_STATE.ABSTAINED
        : contract.scope.requiresApproval
          ? MISSION_STATE.AWAITING_APPROVAL
          : MISSION_STATE.APPROVED;

    const record = {
      contract,
      kortJobId: job.id,
      state: initialState,
      routing,
      approval: null,
      attempts: [],
      ack: null,
      artifact: null,
      verification: null,
      fol: {
        active: Boolean(folAuthority?.info?.available),
        authorityMode: folAuthority?.info?.mode ?? "standalone",
        runId: null,
        phase: null,
        status: null,
        ledgerPath: null,
        briefDir: null,
        verifiedByFolCli: false
      },
      folEvidenceEnvelope: null,
      kortReturnSummary: null,
      cost: { incrementalCostEur: 0, tokenUsage: null },
      lastDispatch: null,
      receipts: [],
      updatedAt: new Date(nowFn()).toISOString()
    };

    addReceipt(record, MISSION_STATE.DRAFT, initialState, {
      routingDecision: routing.decision,
      selectedProvider: routing.selected?.id ?? null,
      scopeHash: contract.scopeHash
    });

    ledger.missions[contract.missionId] = record;
    ledger.byIdempotencyKey[contract.idempotencyKey] = contract.missionId;
    await saveAll(ledger);
    return { deduplicated: false, mission: record };
  }

  /**
   * Step 2 (Human gate): Record explicit scoped approval (fail-closed).
   */
  async function approveMission(missionId, approval) {
    const ledger = await loadAll();
    const record = ledger.missions[missionId];
    if (!record) throw new Error(`Misión no encontrada: ${missionId}`);
    if (record.state === MISSION_STATE.ABSTAINED) {
      throw new Error("No se puede aprobar una misión en estado abstained sin proveedor elegible");
    }
    if (record.state === MISSION_STATE.CANCELLED || record.state === MISSION_STATE.COMPLETED) {
      throw new Error(`No se puede aprobar una misión en estado terminal '${record.state}'`);
    }

    const verified = verifyMissionApproval(record.contract, approval, nowFn());
    const from = record.state;
    record.approval = {
      ...approval,
      verified: true,
      approvalReceiptSha256: verified.approvalReceiptSha256
    };
    record.state = MISSION_STATE.APPROVED;
    record.updatedAt = new Date(nowFn()).toISOString();
    addReceipt(record, from, MISSION_STATE.APPROVED, {
      approvedBy: approval.approvedBy,
      scopeHash: approval.scopeHash,
      approvalReceiptSha256: verified.approvalReceiptSha256
    });
    await saveAll(ledger);
    return record;
  }

  async function pauseMission(missionId, reason = "human_pause") {
    const ledger = await loadAll();
    const record = ledger.missions[missionId];
    if (!record) throw new Error(`Misión no encontrada: ${missionId}`);
    if ([MISSION_STATE.COMPLETED, MISSION_STATE.CANCELLED].includes(record.state)) {
      throw new Error(`No se puede pausar misión en estado '${record.state}'`);
    }
    const from = record.state;
    record.state = MISSION_STATE.PAUSED;
    record.updatedAt = new Date(nowFn()).toISOString();
    addReceipt(record, from, MISSION_STATE.PAUSED, { reason });
    await saveAll(ledger);
    return record;
  }

  async function resumeMission(missionId, options = {}) {
    const ledger = await loadAll();
    const record = ledger.missions[missionId];
    if (!record) throw new Error(`Misión no encontrada: ${missionId}`);
    if (record.state !== MISSION_STATE.PAUSED) {
      return record;
    }
    if (!options.humanAuthAt || typeof options.humanAuthAt !== "string") {
      throw new Error("Reanudar una misión pausada exige humanAuthAt verificable (fail-closed)");
    }
    const nextState = record.approval?.verified ? MISSION_STATE.APPROVED : MISSION_STATE.AWAITING_APPROVAL;
    record.state = nextState;
    record.updatedAt = new Date(nowFn()).toISOString();
    addReceipt(record, MISSION_STATE.PAUSED, nextState, { humanAuthAt: options.humanAuthAt });
    await saveAll(ledger);
    return record;
  }

  async function cancelMission(missionId, reason = "human_cancel") {
    const ledger = await loadAll();
    const record = ledger.missions[missionId];
    if (!record) throw new Error(`Misión no encontrada: ${missionId}`);
    if (record.state === MISSION_STATE.COMPLETED) {
      throw new Error("No se puede cancelar una misión ya completada");
    }
    const from = record.state;
    record.state = MISSION_STATE.CANCELLED;
    record.updatedAt = new Date(nowFn()).toISOString();
    addReceipt(record, from, MISSION_STATE.CANCELLED, { reason });
    await saveAll(ledger);
    return record;
  }

  /**
   * Step 3 (Founder/FOL Dispatch → Real Agent → Verify → Return to Kort).
   * Guarantees:
   * - Fail-closed without explicit human approval (when requiresApproval=true)
   * - Fail-closed on sensitive data leak, scope violation, budget violation, or expiry
   * - No duplicate dispatch on restart/re-call once dispatched/acknowledged/completed
   * - Bounded retries (<= maxRetries)
   * - Strict evidence gate: ACK without verifiable artifact NEVER completes the mission
   */
  async function dispatchMission(missionId, execInput) {
    const ledger = await loadAll();
    const record = ledger.missions[missionId];
    if (!record) throw new Error(`Misión no encontrada: ${missionId}`);

    // Idempotency & restart recovery: never duplicate an already-dispatched or completed mission
    if (
      record.state === MISSION_STATE.COMPLETED ||
      record.state === MISSION_STATE.DISPATCHED ||
      record.state === MISSION_STATE.ACKNOWLEDGED ||
      record.state === MISSION_STATE.VERIFYING
    ) {
      return { deduplicated: true, mission: record };
    }

    if (record.state === MISSION_STATE.PAUSED || record.state === MISSION_STATE.CANCELLED) {
      const err = new Error(`BLOQUEO_ESTADO: misión en estado '${record.state}' no puede despacharse`);
      err.code = "MISSION_NOT_DISPATCHABLE";
      throw err;
    }

    if (record.state === MISSION_STATE.ABSTAINED || !record.routing?.selected) {
      const err = new Error("BLOQUEO_PROVEEDOR: routing abstuvo selección; no hay agente elegible");
      err.code = "NO_ELIGIBLE_PROVIDER";
      throw err;
    }

    if (record.contract.scope.requiresApproval) {
      if (record.state !== MISSION_STATE.APPROVED || !record.approval?.verified) {
        const err = new Error("BLOQUEO_APROBACION: misión sin aprobación humana explícita no despacha");
        err.code = "APPROVAL_REQUIRED";
        throw err;
      }
      // Re-verify approval & expiry at dispatch time (TOCTOU protection)
      verifyMissionApproval(record.contract, record.approval, nowFn());
    }

    const provider = record.routing.selected;
    const adapter = adapters.get(provider.id);
    if (!adapter) {
      record.state = MISSION_STATE.BLOCKED;
      record.updatedAt = new Date(nowFn()).toISOString();
      addReceipt(record, MISSION_STATE.APPROVED, MISSION_STATE.BLOCKED, {
        code: "ADAPTER_NOT_REGISTERED",
        providerId: provider.id
      });
      await saveAll(ledger);
      const err = new Error(`Adaptador no disponible para '${provider.id}'`);
      err.code = "ADAPTER_NOT_REGISTERED";
      throw err;
    }

    // Scope, budget, forbidden action, and path checks
    assertWithinMissionScope(
      record.contract,
      {
        tool: execInput.tool ?? `${provider.id}:read-only-diagnostic`,
        repo: execInput.repo,
        targetPaths: execInput.targetPaths ?? [],
        requestedActions: execInput.requestedActions ?? [],
        requestedEffects: execInput.requestedEffects ?? ["read_repo"],
        estimatedCostEur:
          typeof execInput.estimatedCostEur === "number"
            ? execInput.estimatedCostEur
            : provider.incrementalCostEur
      },
      nowFn()
    );

    // Mandatory privacy / sensitive leak barrier before crossing external boundary
    assertNoSensitiveDataLeak(
      { prompt: execInput.prompt, context: execInput.context ?? null },
      adapter.privacyClass ?? provider.privacyClass
    );

    // Real Founder Operator Loop (FOL) governance binding (single authority; fail-closed if required)
    const useFol = Boolean(folAuthority?.info?.available && execInput.repoRoot);
    if (requireFolAuthority && !useFol) {
      const err = new Error(
        `FOL_AUTHORITY_UNAVAILABLE: ${folAuthority?.info?.reason ?? "FOL no configurado"}`
      );
      err.code = "FOL_AUTHORITY_UNAVAILABLE";
      throw err;
    }

    let folRunId = null;
    if (useFol) {
      const folBegin = await folAuthority.beginRun({
        repoRoot: execInput.repoRoot,
        jobId: record.contract.missionId,
        providerId: provider.id,
        allowedPaths: record.contract.scope.allowedPaths,
        targetPaths: execInput.targetPaths ?? [],
        maxIterations: 1 + record.contract.scope.maxRetries,
        costBudget: record.contract.scope.maxIncrementalCostEur
      });
      folRunId = folBegin.run_id;
      record.fol = {
        active: true,
        authorityMode: folAuthority.info.mode,
        runId: folRunId,
        phase: folBegin.phase,
        status: folBegin.status,
        baseSha: folBegin.base_sha,
        branch: folBegin.branch,
        ledgerPath: folBegin.ledger_path,
        briefDir: folBegin.brief_dir,
        verifiedByFolCli: false
      };
      addReceipt(record, record.state, record.state, {
        folEvent: "beginRun",
        folRunId,
        folPhase: folBegin.phase
      });
      await saveAll(ledger);
      onProgress?.(record);
    }

    // Persist dispatched checkpoint BEFORE external side-effect (crash-safe anti-duplication)
    const maxAttempts = 1 + record.contract.scope.maxRetries;
    let lastResult = null;
    const rawArtifactPath =
      execInput.artifactPath ?? path.join(artifactsDir, `${record.contract.missionId}-report.md`);
    const resolvedArtifactsDir = path.resolve(artifactsDir);
    const artifactPath = path.resolve(rawArtifactPath);
    const relArtifact = path.relative(resolvedArtifactsDir, artifactPath);
    if (!relArtifact || relArtifact.startsWith("..") || path.isAbsolute(relArtifact)) {
      const err = new Error(
        `BLOQUEO_ALCANCE: artifactPath fuera de artifactsDir (${artifactPath})`
      );
      err.code = "ARTIFACT_PATH_OUT_OF_BOUNDS";
      throw err;
    }
    await mkdir(path.dirname(artifactPath), { recursive: true });

    for (let attemptNum = 1; attemptNum <= maxAttempts; attemptNum += 1) {
      const prevState = record.state;
      record.state = MISSION_STATE.DISPATCHED;
      record.updatedAt = new Date(nowFn()).toISOString();
      addReceipt(record, prevState, MISSION_STATE.DISPATCHED, {
        attempt: attemptNum,
        maxAttempts,
        providerId: provider.id,
        executionMode: adapter.executionMode ?? "real"
      });
      await saveAll(ledger);
      onProgress?.(record);

      const res = await adapter.dispatch({
        missionId: record.contract.missionId,
        repo: execInput.repo,
        repoRoot: execInput.repoRoot,
        prompt: execInput.prompt,
        artifactPath
      });
      lastResult = res;
      record.lastDispatch = {
        attempt: attemptNum,
        executionMode: res.executionMode ?? adapter.executionMode ?? "real",
        at: new Date(nowFn()).toISOString()
      };
      record.attempts.push({
        attempt: attemptNum,
        providerId: provider.id,
        ackReceived: Boolean(res.ack?.received),
        ackId: res.ack?.ackId ?? null,
        exitCode: res.ack?.exitCode ?? null,
        error: res.error ?? null,
        at: new Date(nowFn()).toISOString()
      });

      if (res.cost) {
        record.cost = res.cost;
      }

      if (res.ack?.received) {
        record.ack = { ...res.ack, note: ACK_NOTE };
        record.state = MISSION_STATE.ACKNOWLEDGED;
        record.updatedAt = new Date(nowFn()).toISOString();
        addReceipt(record, MISSION_STATE.DISPATCHED, MISSION_STATE.ACKNOWLEDGED, {
          ackId: res.ack.ackId,
          providerId: provider.id,
          exitCode: res.ack.exitCode
        });
        await saveAll(ledger);
        onProgress?.(record);
      }

      if (!res.error) {
        break;
      }

      // Bounded retry only when explicitly retryable and attempts remain
      if (!res.error.retryable || attemptNum >= maxAttempts) {
        const fromErr = record.state;
        record.state = MISSION_STATE.FAILED;
        record.updatedAt = new Date(nowFn()).toISOString();
        addReceipt(record, fromErr, MISSION_STATE.FAILED, {
          code: res.error.code,
          message: res.error.message,
          attempts: attemptNum
        });
        record.folEvidenceEnvelope = buildFolEvidenceEnvelope(record, execInput.repo);
        if (useFol && folRunId) {
          try {
            const evRes = await folAuthority.recordEvidence({
              repoRoot: execInput.repoRoot,
              folRunId,
              evidenceEnvelope: {
                ...record.folEvidenceEnvelope,
                failureReason: res.error.message
              }
            });
            record.fol.phase = evRes.phase;
            record.fol.status = evRes.status;
          } catch (folErr) {
            record.fol.error = folErr.message;
          }
        }
        record.kortReturnSummary = formatKortMissionReport(record);
        await saveAll(ledger);
        onProgress?.(record);
        return { deduplicated: false, mission: record };
      }
    }

    // Strict Evidence Gate: ACK alone NEVER completes a mission.
    const fromAck = record.state;
    record.state = MISSION_STATE.VERIFYING;
    record.updatedAt = new Date(nowFn()).toISOString();
    addReceipt(record, fromAck, MISSION_STATE.VERIFYING, {
      artifactPath: lastResult?.artifact?.path ?? null
    });
    await saveAll(ledger);

    const verification = await verifyMissionArtifact({
      artifact: lastResult?.artifact ?? null,
      repoRoot: execInput.repoRoot ?? null,
      criteria: record.contract.acceptanceCriteria
    });

    record.artifact = lastResult?.artifact
      ? {
          path: lastResult.artifact.path,
          sha256: lastResult.artifact.sha256,
          bytes: lastResult.artifact.bytes
        }
      : null;
    record.verification = verification;

    if (!verification.passed) {
      record.state = MISSION_STATE.FAILED;
      record.updatedAt = new Date(nowFn()).toISOString();
      addReceipt(record, MISSION_STATE.VERIFYING, MISSION_STATE.FAILED, {
        code: verification.code,
        summary: verification.summary
      });
      record.folEvidenceEnvelope = buildFolEvidenceEnvelope(record, execInput.repo);
      if (useFol && folRunId) {
        try {
          const evRes = await folAuthority.recordEvidence({
            repoRoot: execInput.repoRoot,
            folRunId,
            evidenceEnvelope: record.folEvidenceEnvelope
          });
          record.fol.phase = evRes.phase;
          record.fol.status = evRes.status;
        } catch (folErr) {
          record.fol.error = folErr.message;
        }
      }
      record.kortReturnSummary = formatKortMissionReport(record);
      await saveAll(ledger);
      onProgress?.(record);
      return { deduplicated: false, mission: record };
    }

    // Complete through real FOL governance gate when bound, then close kort_jobs
    record.folEvidenceEnvelope = buildFolEvidenceEnvelope(record, execInput.repo);
    if (useFol && folRunId) {
      const evRes = await folAuthority.recordEvidence({
        repoRoot: execInput.repoRoot,
        folRunId,
        evidenceEnvelope: record.folEvidenceEnvelope
      });
      record.fol.phase = evRes.phase;
      record.fol.status = evRes.status;
      const decRes = await folAuthority.recordDecision({
        repoRoot: execInput.repoRoot,
        folRunId,
        decision: "COMPLETE"
      });
      const cliStatus = await folAuthority.readStatus({
        repoRoot: execInput.repoRoot,
        folRunId
      });
      record.fol.phase = cliStatus.phase ?? decRes.phase;
      record.fol.status = cliStatus.status ?? decRes.status;
      record.fol.verifiedByFolCli = cliStatus.status === "COMPLETED";
    }

    record.state = MISSION_STATE.COMPLETED;
    record.updatedAt = new Date(nowFn()).toISOString();
    addReceipt(record, MISSION_STATE.VERIFYING, MISSION_STATE.COMPLETED, {
      artifactSha256: verification.sha256,
      checksPassed: verification.checks.length,
      folRunId: record.fol?.runId ?? null,
      folStatus: record.fol?.status ?? null
    });
    await jobsEngine.complete(record.kortJobId);
    record.folEvidenceEnvelope = buildFolEvidenceEnvelope(record, execInput.repo);
    record.kortReturnSummary = formatKortMissionReport(record);
    await saveAll(ledger);
    onProgress?.(record);

    return { deduplicated: false, mission: record };
  }

  return {
    dataDir,
    ledgerPath,
    jobsEngine,
    proposeMission,
    approveMission,
    dispatchMission,
    pauseMission,
    resumeMission,
    cancelMission,
    getMission,
    listMissions,
    close() {
      jobsEngine.close();
    }
  };
}

export function formatKortMissionReport(record) {
  const c = record.contract;
  const provider = record.routing?.selected?.id ?? "ninguno (abstención)";
  const ackLine = record.ack?.received
    ? `Acuse receptor: ${record.ack.ackId} (${record.ack.providerId}, exit=${record.ack.exitCode}, ${record.ack.durationMs ?? 0}ms). ${ACK_NOTE}`
    : "Acuse receptor: no recibido.";
  const verLine = record.verification
    ? `Verificación: ${record.verification.passed ? "PASS" : "FAIL"} (${record.verification.code}) — ${record.verification.summary}`
    : "Verificación: no ejecutada.";
  const artLine = record.artifact
    ? `Artefacto: ${record.artifact.path} (SHA-256: ${record.artifact.sha256}, ${record.artifact.bytes} bytes)`
    : "Artefacto: ninguno.";
  const folLine = record.fol?.runId
    ? `FOL run_id: ${record.fol.runId} (fase=${record.fol.phase}, estado=${record.fol.status}, verificadoCLI=${record.fol.verifiedByFolCli ? "SI" : "NO"})`
    : `FOL: ${record.fol?.authorityMode ?? "no-vinculado"}`;
  return [
    `[Kort ← Founder/FOL] Misión ${c.missionId} · Estado: ${record.state.toUpperCase()}`,
    `Objetivo: ${c.scope.objective}`,
    folLine,
    `Proveedor seleccionado: ${provider} (${record.routing?.explanation ?? ""})`,
    `Modo ejecución: ${record.lastDispatch?.executionMode ?? "no-despachado"} · Coste incremental: ${record.cost?.incrementalCostEur ?? 0} EUR`,
    ackLine,
    artLine,
    verLine
  ].join("\n");
}
