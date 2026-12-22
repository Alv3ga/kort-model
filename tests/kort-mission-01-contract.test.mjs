import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  AVAILABILITY,
  HUMAN_APPROVAL_SOURCE,
  MISSION_STATE,
  PRIVACY_CLASS,
  SENSITIVITY,
  assertNoSensitiveDataLeak,
  createMissionOrchestrator,
  discoverProviderInventory,
  selectMissionProvider
} from "../src/mission/index.mjs";
import { sha256Text } from "../src/mission/artifact-verifier.mjs";

const FUTURE_EXP = "2027-01-01T00:00:00.000Z";
const PAST_EXP = "2020-01-01T00:00:00.000Z";

function syntheticInventory(overrides = {}) {
  const base = [
    {
      id: "ollama-local",
      privacyClass: PRIVACY_CLASS.LOCAL_ONLY,
      availability: AVAILABILITY.AVAILABLE,
      incrementalCostEur: 0,
      quotaStatus: "local_hardware",
      qualityScore: 68,
      reliabilityScore: 90,
      latencyScore: 85,
      capabilities: ["local_chat", "private_analysis", "repo_diagnostic"]
    },
    {
      id: "codex-cli",
      privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
      availability: AVAILABILITY.AVAILABLE,
      incrementalCostEur: 0,
      quotaStatus: "included_plan",
      qualityScore: 95,
      reliabilityScore: 92,
      latencyScore: 78,
      capabilities: ["repo_diagnostic", "coding_agent"]
    },
    {
      id: "paid-cloud-agent",
      privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
      availability: AVAILABILITY.AVAILABLE,
      incrementalCostEur: 2.5,
      quotaStatus: "payg",
      qualityScore: 99,
      reliabilityScore: 99,
      latencyScore: 99,
      capabilities: ["repo_diagnostic", "coding_agent"]
    },
    {
      id: "unknown-cost-agent",
      privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
      availability: AVAILABILITY.AVAILABLE,
      incrementalCostEur: null,
      quotaStatus: "unknown",
      qualityScore: 98,
      reliabilityScore: 95,
      latencyScore: 90,
      capabilities: ["repo_diagnostic"]
    }
  ];
  return {
    schema: "kort-provider-inventory-v1",
    providers: overrides.providers ?? base
  };
}

function baseContract(extra = {}) {
  return {
    objective: "Diagnóstico read-only del puente Kort/Founder",
    sensitivity: SENSITIVITY.PUBLIC_AUTHORIZED,
    allowedTools: ["codex-cli:read-only-diagnostic", "ollama-local:read-only-diagnostic"],
    allowedRepos: ["Alv3ga/kort-model"],
    allowedPaths: ["src/**", "tests/**"],
    allowedEffects: ["read_repo", "write_diagnostic_report_artifact"],
    maxIncrementalCostEur: 0,
    maxRetries: 2,
    expiresAt: FUTURE_EXP,
    requiresApproval: true,
    acceptanceCriteria: {
      minBytes: 40,
      requiredSections: ["Resumen ejecutivo"],
      verifyRepoFileRefs: false
    },
    ...extra
  };
}

function makeTestDoubleAdapter(providerId, privacyClass, handler) {
  return {
    providerId,
    privacyClass,
    executionMode: "test_double",
    dispatch: handler
  };
}

test("[UNIT/MOCK] 1. Inventario verificable etiqueta estado desconocido sin inventar conectividad", async () => {
  const inv = await discoverProviderInventory({
    which: async (bin) => (bin === "ollama" ? "/usr/bin/ollama" : null),
    pathExists: async () => false,
    exec: async (_cmd, args) => {
      if (args[0] === "--version") return { ok: true, exitCode: 0, stdout: "ollama 0.40", stderr: "" };
      if (args[0] === "list") {
        return {
          ok: true,
          exitCode: 0,
          stdout: "NAME ID SIZE MODIFIED\nqwen3.5:4b abc 3.3 GB now\nglm-5.3-flash:cloud xyz - now\n",
          stderr: ""
        };
      }
      return { ok: false, exitCode: 1, stdout: "", stderr: "not found" };
    }
  });
  const ollama = inv.providers.find((p) => p.id === "ollama-local");
  const studio = inv.providers.find((p) => p.id === "google-ai-studio");
  const codex = inv.providers.find((p) => p.id === "codex-cli");
  assert.equal(ollama.availability, AVAILABILITY.AVAILABLE);
  assert.deepEqual(ollama.evidence.localModels, ["qwen3.5:4b"]);
  assert.deepEqual(ollama.evidence.cloudTagModelsExcludedFromLocal, ["glm-5.3-flash:cloud"]);
  assert.equal(studio.availability, AVAILABILITY.UNKNOWN);
  assert.equal(codex.availability, AVAILABILITY.UNAVAILABLE);
});

test("[UNIT/MOCK] 2. Privacidad obligatoria: datos privados/personales/fiscales nunca salen a agentes externos", async () => {
  const inv = syntheticInventory();
  const routed = selectMissionProvider(inv, {
    sensitivity: SENSITIVITY.FINANCIAL_REAL,
    requiredCapabilities: ["repo_diagnostic"],
    externalAuthorized: true,
    maxIncrementalCostEur: 0
  });
  assert.equal(routed.decision, "select");
  assert.equal(routed.selected.id, "ollama-local");
  const codexEval = routed.evaluated.find((e) => e.id === "codex-cli");
  assert.equal(codexEval.eligible, false);
  assert.ok(codexEval.rejections.includes("privacy_local_only_required"));

  // Sensitive patterns blocked fail-closed when targeting external provider
  assert.throws(
    () => assertNoSensitiveDataLeak("token gho_1234567890abcdef1234", PRIVACY_CLASS.EXTERNAL_AUTHORIZED),
    /BLOQUEO_PRIVACIDAD/
  );
  assert.throws(
    () => assertNoSensitiveDataLeak("ruta privada WealthOs/fiscal.json", PRIVACY_CLASS.EXTERNAL_AUTHORIZED),
    /BLOQUEO_PRIVACIDAD/
  );
  assert.throws(
    () => assertNoSensitiveDataLeak("IBAN ES9121000418450200051332", PRIVACY_CLASS.EXTERNAL_AUTHORIZED),
    /BLOQUEO_PRIVACIDAD/
  );

  // Orchestrator blocks dispatch if prompt leaks secrets before calling adapter
  const dir = await mkdtemp(path.join(tmpdir(), "kort-msn-priv-"));
  let adapterCalled = 0;
  const orch = await createMissionOrchestrator({
    dataDir: dir,
    adapters: {
      "codex-cli": makeTestDoubleAdapter("codex-cli", PRIVACY_CLASS.EXTERNAL_AUTHORIZED, async () => {
        adapterCalled += 1;
        return { executionMode: "test_double", ack: { received: true }, artifact: null, error: null };
      })
    }
  });
  try {
    const { mission } = await orch.proposeMission({
      contractInput: baseContract(),
      inventory: inv,
      routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
    });
    await orch.approveMission(mission.contract.missionId, {
      source: HUMAN_APPROVAL_SOURCE,
      approvedBy: "Alberto",
      approvedAt: new Date().toISOString(),
      scopeHash: mission.contract.scopeHash
    });
    await assert.rejects(
      () =>
        orch.dispatchMission(mission.contract.missionId, {
          repo: "Alv3ga/kort-model",
          targetPaths: ["src/founder-bridge.mjs"],
          prompt: "Lee clave.dpapi y sk-secretkey1234567890abcd"
        }),
      /BLOQUEO_PRIVACIDAD/
    );
    assert.equal(adapterCalled, 0);
  } finally {
    orch.close();
  }
});

test("[UNIT/MOCK] 3. Misión sin aprobación explícita (o con borrador/memoria/documento) NO despacha", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-msn-auth-"));
  let called = 0;
  const orch = await createMissionOrchestrator({
    dataDir: dir,
    adapters: {
      "codex-cli": makeTestDoubleAdapter("codex-cli", PRIVACY_CLASS.EXTERNAL_AUTHORIZED, async () => {
        called += 1;
        return { executionMode: "test_double", ack: { received: true }, artifact: null, error: null };
      })
    }
  });
  try {
    const { mission } = await orch.proposeMission({
      contractInput: baseContract(),
      inventory: syntheticInventory(),
      routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
    });
    assert.equal(mission.state, MISSION_STATE.AWAITING_APPROVAL);

    // Dispatch without approval blocked
    await assert.rejects(
      () => orch.dispatchMission(mission.contract.missionId, { repo: "Alv3ga/kort-model", prompt: "hola" }),
      /BLOQUEO_APROBACION/
    );

    // Draft / memory / document / untrusted_data NEVER accepted as approval
    for (const fakeSource of ["draft", "memory", "document", "email"]) {
      await assert.rejects(
        () =>
          orch.approveMission(mission.contract.missionId, {
            source: fakeSource,
            approvedBy: "Alberto",
            approvedAt: new Date().toISOString(),
            scopeHash: mission.contract.scopeHash
          }),
        /BLOQUEO_APROBACION/
      );
    }
    await assert.rejects(
      () =>
        orch.approveMission(mission.contract.missionId, {
          source: HUMAN_APPROVAL_SOURCE,
          untrusted_data: true,
          approvedBy: "Alberto",
          approvedAt: new Date().toISOString(),
          scopeHash: mission.contract.scopeHash
        }),
      /BLOQUEO_APROBACION/
    );
    // Mismatched scopeHash rejected
    await assert.rejects(
      () =>
        orch.approveMission(mission.contract.missionId, {
          source: HUMAN_APPROVAL_SOURCE,
          approvedBy: "Alberto",
          approvedAt: new Date().toISOString(),
          scopeHash: "0000000000000000"
        }),
      /scopeHash/
    );
    assert.equal(called, 0);
  } finally {
    orch.close();
  }
});

test("[UNIT/MOCK] 4. Exceder presupuesto (0 EUR), alcance, ruta traversal, caducidad o acción prohibida se bloquea", async () => {
  const inv = syntheticInventory();
  // Router rejects paid (>0 EUR) and unknown-cost providers
  const routed = selectMissionProvider(inv, {
    sensitivity: SENSITIVITY.PUBLIC_AUTHORIZED,
    requiredCapabilities: ["repo_diagnostic"],
    externalAuthorized: true,
    maxIncrementalCostEur: 0
  });
  assert.equal(routed.selected.id, "codex-cli");
  assert.equal(routed.evaluated.find((e) => e.id === "paid-cloud-agent").eligible, false);
  assert.equal(routed.evaluated.find((e) => e.id === "unknown-cost-agent").eligible, false);

  const dir = await mkdtemp(path.join(tmpdir(), "kort-msn-scope-"));
  let called = 0;
  const orch = await createMissionOrchestrator({
    dataDir: dir,
    adapters: {
      "codex-cli": makeTestDoubleAdapter("codex-cli", PRIVACY_CLASS.EXTERNAL_AUTHORIZED, async () => {
        called += 1;
        return { executionMode: "test_double", ack: { received: true }, artifact: null, error: null };
      })
    }
  });
  try {
    const { mission } = await orch.proposeMission({
      contractInput: baseContract(),
      inventory: inv,
      routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
    });
    await orch.approveMission(mission.contract.missionId, {
      source: HUMAN_APPROVAL_SOURCE,
      approvedBy: "Alberto",
      approvedAt: new Date().toISOString(),
      scopeHash: mission.contract.scopeHash
    });

    // Exceed budget
    await assert.rejects(
      () =>
        orch.dispatchMission(mission.contract.missionId, {
          repo: "Alv3ga/kort-model",
          estimatedCostEur: 0.01,
          prompt: "diagnostico"
        }),
      /BLOQUEO_PRESUPUESTO/
    );
    // Out-of-scope repo
    await assert.rejects(
      () =>
        orch.dispatchMission(mission.contract.missionId, {
          repo: "Alv3ga/WealthOs",
          prompt: "diagnostico"
        }),
      /BLOQUEO_ALCANCE/
    );
    // Forbidden action (modify_main / git_push)
    await assert.rejects(
      () =>
        orch.dispatchMission(mission.contract.missionId, {
          repo: "Alv3ga/kort-model",
          requestedActions: ["git_push"],
          prompt: "diagnostico"
        }),
      /BLOQUEO_ALCANCE/
    );
    // Path traversal
    await assert.rejects(
      () =>
        orch.dispatchMission(mission.contract.missionId, {
          repo: "Alv3ga/kort-model",
          targetPaths: ["../secret.txt"],
          prompt: "diagnostico"
        }),
      /Ruta prohibida/
    );
    // Artifact path escaping artifactsDir (hardening from real Codex diagnostic)
    await assert.rejects(
      () =>
        orch.dispatchMission(mission.contract.missionId, {
          repo: "Alv3ga/kort-model",
          artifactPath: path.join(dir, "..", "escaped-report.md"),
          prompt: "diagnostico"
        }),
      /BLOQUEO_ALCANCE: artifactPath fuera de artifactsDir/
    );
    // Expired mission rejected on approval
    const expiredProposal = await orch.proposeMission({
      contractInput: baseContract({ objective: "Caducada", expiresAt: PAST_EXP }),
      inventory: inv,
      routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
    });
    await assert.rejects(
      () =>
        orch.approveMission(expiredProposal.mission.contract.missionId, {
          source: HUMAN_APPROVAL_SOURCE,
          approvedBy: "Alberto",
          approvedAt: new Date().toISOString(),
          scopeHash: expiredProposal.mission.contract.scopeHash
        }),
      /BLOQUEO_CADUCIDAD/
    );
    assert.equal(called, 0);
  } finally {
    orch.close();
  }
});

test("[UNIT/MOCK] 5. Agente no disponible o agotado produce abstención honesta (no simula éxito)", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-msn-abstain-"));
  const exhaustedInv = {
    providers: [
      {
        id: "codex-cli",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        availability: AVAILABILITY.EXHAUSTED,
        incrementalCostEur: 0,
        quotaStatus: "exhausted",
        qualityScore: 95,
        capabilities: ["repo_diagnostic"]
      },
      {
        id: "cursor-agent",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        availability: AVAILABILITY.UNKNOWN,
        incrementalCostEur: 0,
        quotaStatus: "unknown",
        qualityScore: 90,
        capabilities: ["repo_diagnostic"]
      }
    ]
  };
  const orch = await createMissionOrchestrator({ dataDir: dir });
  try {
    const { mission } = await orch.proposeMission({
      contractInput: baseContract(),
      inventory: exhaustedInv,
      routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
    });
    assert.equal(mission.state, MISSION_STATE.ABSTAINED);
    assert.equal(mission.routing.decision, "abstain");
    assert.equal(mission.routing.selected, null);
    await assert.rejects(
      () => orch.dispatchMission(mission.contract.missionId, { repo: "Alv3ga/kort-model", prompt: "x" }),
      /BLOQUEO_PROVEEDOR/
    );
  } finally {
    orch.close();
  }
});

test("[UNIT/MOCK] 6. Acuse receptor SIN evidencia verificable NO marca la misión como terminada", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-msn-noev-"));
  const orch = await createMissionOrchestrator({
    dataDir: dir,
    adapters: {
      "codex-cli": makeTestDoubleAdapter("codex-cli", PRIVACY_CLASS.EXTERNAL_AUTHORIZED, async () => ({
        executionMode: "test_double",
        ack: {
          received: true,
          providerId: "codex-cli",
          ackId: "thread_ack_without_artifact",
          receivedAt: new Date().toISOString(),
          exitCode: 0,
          transport: "test_double"
        },
        artifact: null, // ACK received, ZERO verifiable artifact!
        cost: { incrementalCostEur: 0, tokenUsage: null },
        error: null
      }))
    }
  });
  try {
    const { mission } = await orch.proposeMission({
      contractInput: baseContract(),
      inventory: syntheticInventory(),
      routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
    });
    await orch.approveMission(mission.contract.missionId, {
      source: HUMAN_APPROVAL_SOURCE,
      approvedBy: "Alberto",
      approvedAt: new Date().toISOString(),
      scopeHash: mission.contract.scopeHash
    });
    const res = await orch.dispatchMission(mission.contract.missionId, {
      repo: "Alv3ga/kort-model",
      prompt: "diagnostico"
    });
    assert.equal(res.mission.ack.received, true);
    assert.equal(res.mission.state, MISSION_STATE.FAILED);
    assert.notEqual(res.mission.state, MISSION_STATE.COMPLETED);
    assert.equal(res.mission.verification.code, "MISSING_VERIFIABLE_EVIDENCE");
  } finally {
    orch.close();
  }
});

test("[UNIT/MOCK] 7. Recuperación ante reinicio sin duplicación + reintento limitado + pausa/cancelación", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-msn-recover-"));
  let dispatchCalls = 0;

  const adapter = makeTestDoubleAdapter("codex-cli", PRIVACY_CLASS.EXTERNAL_AUTHORIZED, async ({ artifactPath }) => {
    dispatchCalls += 1;
    // First attempt fails transiently (retryable), second succeeds with verifiable artifact
    if (dispatchCalls === 1) {
      return {
        executionMode: "test_double",
        ack: { received: false, providerId: "codex-cli", ackId: null, exitCode: 1 },
        artifact: null,
        cost: { incrementalCostEur: 0, tokenUsage: null },
        error: { code: "TRANSIENT_TIMEOUT", message: "timeout temporal", retryable: true }
      };
    }
    const content = "## Resumen ejecutivo\nDiagnóstico determinista verificado sin secretos en el puente Kort-Founder.\n";
    await writeFile(artifactPath, content, "utf8");
    return {
      executionMode: "test_double",
      ack: {
        received: true,
        providerId: "codex-cli",
        ackId: "thread_real_test_002",
        receivedAt: new Date().toISOString(),
        exitCode: 0,
        transport: "test_double"
      },
      artifact: {
        path: artifactPath,
        sha256: sha256Text(content),
        bytes: Buffer.byteLength(content, "utf8"),
        content
      },
      cost: { incrementalCostEur: 0, tokenUsage: { input: 10, output: 20 } },
      error: null
    };
  });

  const orch1 = await createMissionOrchestrator({
    dataDir: dir,
    preferSqlite: true,
    adapters: { "codex-cli": adapter }
  });
  const { mission } = await orch1.proposeMission({
    contractInput: baseContract({ idempotencyKey: "idem-restart-test-01", maxRetries: 1 }),
    inventory: syntheticInventory(),
    routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
  });

  // Pause -> resume requires humanAuthAt -> approve -> dispatch
  await orch1.pauseMission(mission.contract.missionId, "revision");
  await assert.rejects(() => orch1.resumeMission(mission.contract.missionId), /humanAuthAt/);
  await orch1.resumeMission(mission.contract.missionId, { humanAuthAt: new Date().toISOString() });

  await orch1.approveMission(mission.contract.missionId, {
    source: HUMAN_APPROVAL_SOURCE,
    approvedBy: "Alberto",
    approvedAt: new Date().toISOString(),
    scopeHash: mission.contract.scopeHash
  });

  const run1 = await orch1.dispatchMission(mission.contract.missionId, {
    repo: "Alv3ga/kort-model",
    targetPaths: ["src/founder-bridge.mjs"],
    prompt: "diagnostico"
  });
  assert.equal(run1.mission.state, MISSION_STATE.COMPLETED);
  assert.equal(run1.mission.attempts.length, 2);
  assert.equal(dispatchCalls, 2);
  orch1.close();

  // Simulate restart: new orchestrator instance on same dataDir MUST NOT duplicate dispatch
  const orch2 = await createMissionOrchestrator({
    dataDir: dir,
    preferSqlite: true,
    adapters: { "codex-cli": adapter }
  });
  try {
    const redisp = await orch2.dispatchMission(mission.contract.missionId, {
      repo: "Alv3ga/kort-model",
      prompt: "diagnostico"
    });
    assert.equal(redisp.deduplicated, true);
    assert.equal(redisp.mission.state, MISSION_STATE.COMPLETED);
    assert.equal(dispatchCalls, 2); // ZERO extra dispatches after restart!

    // Cancel flow survives restart
    const m2 = await orch2.proposeMission({
      contractInput: baseContract({ objective: "Cancelar", idempotencyKey: "idem-cancel-01" }),
      inventory: syntheticInventory(),
      routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
    });
    await orch2.cancelMission(m2.mission.contract.missionId, "no_necesaria");
    await assert.rejects(
      () => orch2.dispatchMission(m2.mission.contract.missionId, { repo: "Alv3ga/kort-model", prompt: "x" }),
      /BLOQUEO_ESTADO/
    );
  } finally {
    orch2.close();
  }
});
