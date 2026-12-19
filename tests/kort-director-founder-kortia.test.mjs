import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { reply } from "../src/conversation.mjs";
import { interpret } from "../src/intents.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { openSession } from "../src/session.mjs";
import { bundleFromRows } from "../src/founder-status.mjs";
import {
  AVAILABILITY,
  DIRECTOR_STEP,
  HUMAN_APPROVAL_SOURCE,
  MISSION_STATE,
  PRIVACY_CLASS,
  assertNoSensitiveDataLeak,
  createKortDirectorBridge,
  createKortiaFinanceBridge,
  createKortMissionRuntime,
  createMissionOrchestrator,
  validateInvoiceInput
} from "../src/mission/index.mjs";
import { createKortiaBridgeWithWealthOsStub } from "./helpers/wealthos-bridge-fixture.mjs";
import { stubCanonicalInvoiceImpact, STUB_ENGINE_VERSION } from "../src/mission/wealthos-stub-server.mjs";
import { toWealthOsInvoiceRequest } from "../src/mission/wealthos-invoice-contract.mjs";
import { sha256Text } from "../src/mission/artifact-verifier.mjs";

const execFileAsync = promisify(execFile);
const FUTURE_EXP = "2027-06-01T00:00:00.000Z";

function fakeInventory() {
  return {
    schema: "kort-provider-inventory-v1",
    providers: [
      {
        id: "codex-cli",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        availability: AVAILABILITY.AVAILABLE,
        incrementalCostEur: 0,
        quotaStatus: "included_plan",
        qualityScore: 95,
        reliabilityScore: 92,
        latencyScore: 80,
        capabilities: ["repo_diagnostic", "coding_agent"]
      }
    ]
  };
}

function fakeFolAuthority(events) {
  return {
    info: { available: true, mode: "fol_test_double" },
    async beginRun({ jobId, providerId }) {
      events.push({ step: "beginRun", jobId, providerId });
      return {
        ok: true,
        run_id: "0abc1111111111111111111111111111",
        phase: "IMPLEMENTING",
        status: "ACTIVE",
        base_sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        branch: "feat/test-director",
        ledger_path: "/tmp/fol/ledger.json",
        brief_dir: "/tmp/fol/brief"
      };
    },
    async recordEvidence({ folRunId, evidenceEnvelope }) {
      events.push({ step: "recordEvidence", folRunId });
      return {
        ok: true,
        run_id: folRunId,
        phase: evidenceEnvelope.verification?.passed ? "HUMAN_GATE_REQUIRED" : "FAILED",
        status: evidenceEnvelope.verification?.passed ? "WAITING_HUMAN" : "FAILED"
      };
    },
    async recordDecision({ folRunId, decision }) {
      events.push({ step: "recordDecision", folRunId, decision });
      return { run_id: folRunId, phase: "COMPLETED", status: "COMPLETED" };
    },
    async readStatus({ folRunId }) {
      return { run_id: folRunId, phase: "COMPLETED", status: "COMPLETED" };
    }
  };
}

async function initGitRepoWithHandoff(repoRoot, handoff) {
  await execFileAsync("git", ["init"], { cwd: repoRoot });
  await execFileAsync("git", ["config", "user.email", "kort@test.local"], { cwd: repoRoot });
  await execFileAsync("git", ["config", "user.name", "Kort Test"], { cwd: repoRoot });
  await mkdir(path.join(repoRoot, ".kort-director"), { recursive: true });
  await mkdir(path.join(repoRoot, "tests"), { recursive: true });
  await writeFile(path.join(repoRoot, "tests/director-scope.md"), "# Alcance verificable\n", "utf8");
  await writeFile(
    path.join(repoRoot, ".kort-director/builder-handoff.json"),
    JSON.stringify(handoff, null, 2),
    "utf8"
  );
  await execFileAsync("git", ["add", "."], { cwd: repoRoot });
  await execFileAsync("git", ["commit", "-m", "handoff inicial"], { cwd: repoRoot });
}

test("intents: director-review e incorporación de factura Kortia", () => {
  const directorText =
    "Kort, revisa cómo va Kortia, comprueba qué ha hecho Builder, identifica qué falta y encarga a Founder que continúe.";
  const director = interpret(directorText);
  assert.equal(director.kind, "director-review");
  assert.equal(director.project, "Kortia");

  const invoiceIntent = interpret(
    'incorpora esta factura y dime cómo afecta a mis gastos, mis impuestos y mi liquidez {"baseImposableCents":10000,"documentSourceId":"demo-1","date":"2026-12-01"}'
  );
  assert.equal(invoiceIntent.kind, "kortia-invoice");
});

test("Kortia finance: impacto determinista exacto, persistencia tras reinicio, sin LLM", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kortia-fin-"));
  const invoice = {
    baseImposableCents: 100_000,
    vatRateBps: 2100,
    irpfRetentionBps: 1500,
    category: "software",
    deductible: true,
    date: "2026-12-10",
    currency: "EUR",
    documentSourceId: "factura-sintetica-001",
    documentOrigin: "test_fixture"
  };
  const normalized = validateInvoiceInput(invoice);
  const request = toWealthOsInvoiceRequest(normalized);
  const expected = stubCanonicalInvoiceImpact(request.invoice, {
    operation: "register",
    registration: "created"
  });
  assert.equal(expected.deltas.vatNetMonthly, 0);
  assert.equal(expected.deltas.liquidityMonthly, -1210);
  assert.equal(expected.sourceId, "kort-invoice-impact:factura-sintetica-001");

  const { bridge: bridge1, stub } = await createKortiaBridgeWithWealthOsStub({
    dataDir: dir,
    marginalIrpfBps: 3700
  });
  const incorporated = await bridge1.incorporateInvoice(invoice);
  assert.match(incorporated.receipt.receiptSha256, /^[a-f0-9]{64}$/);
  assert.equal(incorporated.kortiaPayload.sourceId, expected.sourceId);
  assert.equal(incorporated.engineVersion, STUB_ENGINE_VERSION);
  assert.equal(incorporated.impact.liquidity.immediateNetCashDeltaCents, -121_000);

  await stub.close();
  const bridge2 = await createKortiaFinanceBridge({ dataDir: dir, wealthOsUrl: null });
  const entries = await bridge2.listEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].receiptSha256, incorporated.receipt.receiptSha256);
  const month = await bridge2.getMonthTotals("2026-12");
  assert.equal(month.netCashDeltaCents, -121_000);
});

test("negativos: fail-closed sin aprobación, alcance y secretos", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-dir-neg-"));
  const orch = await createMissionOrchestrator({
    dataDir: path.join(dir, "missions"),
    adapters: {
      "codex-cli": {
        providerId: "codex-cli",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        async dispatch() {
          return { executionMode: "test_double", ack: { received: true }, artifact: null, error: null };
        }
      }
    }
  });
  try {
    const { mission } = await orch.proposeMission({
      contractInput: {
        objective: "Prueba fail-closed",
        allowedTools: ["codex-cli:read-only-diagnostic"],
        allowedRepos: ["Alv3ga/kort-model"],
        allowedPaths: ["src/**"],
        allowedEffects: ["read_repo"],
        maxIncrementalCostEur: 0,
        maxRetries: 0,
        expiresAt: FUTURE_EXP,
        requiresApproval: true
      },
      inventory: fakeInventory(),
      routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
    });
    await assert.rejects(
      () =>
        orch.dispatchMission(mission.contract.missionId, {
          repo: "Alv3ga/kort-model",
          prompt: "x",
          estimatedCostEur: 0,
          targetPaths: ["src/founder-bridge.mjs"]
        }),
      /BLOQUEO_APROBACION/
    );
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
          prompt: "x",
          estimatedCostEur: 0,
          targetPaths: ["../outside-repo/secret.txt"]
        }),
      /(BLOQUEO_ALCANCE|Ruta prohibida fuera del repositorio)/
    );
  } finally {
    orch.close();
  }

  assert.throws(
    () =>
      validateInvoiceInput({
        baseImposableCents: 100,
        date: "2026-01-01",
        documentSourceId: "leak",
        documentOrigin: "token gho_1234567890abcdefghijklmnopqrst"
      }),
    /BLOQUEO_PRIVACIDAD/
  );
  assert.throws(
    () => assertNoSensitiveDataLeak("sk-abcdefghijklmnopqrstuvwxyz", PRIVACY_CLASS.EXTERNAL_AUTHORIZED),
    /BLOQUEO_PRIVACIDAD/
  );
});

test("director: recorrido 9 pasos con git real, encargo, FOL y misión verificable", async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), "kort-director-e2e-"));
  const repoRoot = path.join(workspace, "git-repo");
  const dataHome = path.join(workspace, "data");
  await mkdir(repoRoot, { recursive: true });
  await initGitRepoWithHandoff(repoRoot, {
    builderCompleted: false,
    lastNote: "Builder dejó verificación pendiente"
  });

  const seal = await prepareSyntheticProfile(dataHome);
  const memory = await openMemory(dataHome, { seal });
  const session = await openSession(dataHome, { seal });
  const folEvents = [];

  const founderRows = [
    {
      proyecto: "Kortia",
      momento: "2026-12-18T10:00:00+01:00",
      estado: JSON.stringify(["Integración operativa en curso.", []])
    }
  ];
  const loadFounder = async () => bundleFromRows(founderRows);

  const missionRuntime = await createKortMissionRuntime({
    dataDir: path.join(dataHome, "missions"),
    repoRoot,
    memory,
    session,
    inventory: fakeInventory(),
    folAuthority: fakeFolAuthority(folEvents),
    requireFolAuthority: true,
    adapters: {
      "codex-cli": {
        providerId: "codex-cli",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        executionMode: "test_double",
        async dispatch({ artifactPath }) {
          const md = [
            "## Resumen ejecutivo",
            `Handoff inspeccionado en ${repoRoot}: builderCompleted=false.`,
            "## Estado del handoff Builder",
            "Pendiente verificación reversible.",
            "## Compuertas fail-closed verificadas",
            "Referencia verificable: tests/director-scope.md"
          ].join("\n\n");
          await writeFile(artifactPath, md, "utf8");
          return {
            executionMode: "test_double",
            ack: {
              received: true,
              providerId: "codex-cli",
              ackId: "director_run_01",
              receivedAt: new Date().toISOString(),
              durationMs: 12,
              exitCode: 0,
              transport: "test_double"
            },
            artifact: {
              path: artifactPath,
              sha256: sha256Text(md),
              bytes: Buffer.byteLength(md, "utf8"),
              content: md
            },
            cost: { incrementalCostEur: 0, tokenUsage: null },
            error: null
          };
        }
      }
    }
  });

  const directorBridge = createKortDirectorBridge({
    dataDir: path.join(dataHome, "director"),
    repoRoot,
    repoName: "Alv3ga/kort-model"
  });

  const assessed = await directorBridge.assessAndPropose({
    userRequest: "Revisar Kortia y encargar a Founder",
    project: "Kortia",
    loadFounder,
    missionRuntime,
    memory,
    routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
  });

  const stepIds = assessed.steps.map((s) => s.step);
  assert.deepEqual(stepIds, [
    DIRECTOR_STEP.RECOVER_CONTEXT,
    DIRECTOR_STEP.DETECT_PENDING,
    DIRECTOR_STEP.BUILD_ENCARGO,
    DIRECTOR_STEP.PROPOSE_MISSION,
    DIRECTOR_STEP.APPROVAL_GATE
  ]);
  assert.equal(assessed.pendingTask.verifyHint, "builder_not_completed");
  assert.equal(assessed.mission.awaitingApproval, true);

  const blocked = directorBridge.assertDispatchBlockedWithoutApproval(assessed.encargo);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.code, "MISSING_APPROVAL");

  const completed = await directorBridge.continueAfterApproval({
    missionId: assessed.mission.missionId,
    approvedBy: "Alberto (test director)",
    missionRuntime,
    memory,
    waitForCompletion: true
  });

  assert.ok(
    completed.steps.some((s) => s.step === DIRECTOR_STEP.DELEGATE_FOUNDER && s.ok),
    "delegación Founder"
  );
  assert.ok(completed.steps.some((s) => s.step === DIRECTOR_STEP.PERSIST_LESSON));
  assert.equal(completed.mission.state, MISSION_STATE.COMPLETED);

  const allSteps = [...assessed.steps, ...completed.steps].map((s) => s.step);
  for (const expected of Object.values(DIRECTOR_STEP)) {
    assert.ok(allSteps.includes(expected), `falta paso director ${expected}`);
  }

  const historyRaw = await readFile(
    path.join(dataHome, "director/director-history.json"),
    "utf8"
  );
  const history = JSON.parse(historyRaw);
  assert.ok(history.lessons.length >= 1);

  assert.ok(folEvents.some((e) => e.step === "beginRun"));

  const { bridge: chatFinanceBridge, stub: chatWealthOsStub } =
    await createKortiaBridgeWithWealthOsStub({
      dataDir: path.join(dataHome, "kortia-finance")
    });
  const conv = await reply({
    text: "incorpora esta factura y dime cómo afecta a mis gastos, mis impuestos y mi liquidez " +
      JSON.stringify({
        baseImposableCents: 50_000,
        vatRateBps: 2100,
        irpfRetentionBps: 0,
        category: "servicios",
        date: "2026-12-18",
        documentSourceId: "factura-chat-002"
      }),
    memory,
    session,
    loadFounder,
    kortiaFinance: chatFinanceBridge,
    chat: null
  });
  await chatWealthOsStub.close();
  assert.match(conv.text, /Gastos:/);
  assert.ok(conv.receiptSha256);

  missionRuntime.close();
  await memory.close();
  await session.close();
});