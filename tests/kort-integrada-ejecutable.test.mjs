import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFile as execFileCb } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { reply } from "../src/conversation.mjs";
import { interpret } from "../src/intents.mjs";
import { startConversationServer } from "../src/local-server.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { openSession } from "../src/session.mjs";
import { bundleFromRows } from "../src/founder-status.mjs";
import {
  DIRECTOR_STEP,
  MISSION_STATE,
  PRIVACY_CLASS,
  AVAILABILITY,
  createKortDirectorBridge,
  createKortiaFinanceBridge,
  createKortMissionRuntime,
  sha256Text
} from "../src/mission/index.mjs";
import { createKortLoopbackClient } from "../apps/desktop-windows/lib/kort-loopback-client.mjs";
import { createCompanionController } from "../apps/desktop-windows/lib/companion-controller.mjs";
import { createKortiaBridgeWithWealthOsStub } from "./helpers/wealthos-bridge-fixture.mjs";
import { startWealthOsStubServer } from "../src/mission/wealthos-stub-server.mjs";

const execFileAsync = promisify(execFileCb);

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
        branch: "feat/test-integrada",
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

async function initGitRepoWithPendingWork(repoRoot) {
  await execFileAsync("git", ["init"], { cwd: repoRoot });
  await execFileAsync("git", ["config", "user.email", "kort@test.local"], { cwd: repoRoot });
  await execFileAsync("git", ["config", "user.name", "Kort Integrada"], { cwd: repoRoot });
  await mkdir(path.join(repoRoot, ".kort-director"), { recursive: true });
  await mkdir(path.join(repoRoot, "tests"), { recursive: true });
  const pendingPath = path.join(repoRoot, "tests/director-scope.md");
  await writeFile(pendingPath, "# Alcance verificable\n\nPendiente real de verificación Builder.\n", "utf8");
  await writeFile(
    path.join(repoRoot, ".kort-director/builder-handoff.json"),
    JSON.stringify(
      {
        builderCompleted: false,
        lastNote: "Falta cerrar tests/director-scope.md antes de continuar."
      },
      null,
      2
    ),
    "utf8"
  );
  await execFileAsync("git", ["add", "."], { cwd: repoRoot });
  await execFileAsync("git", ["commit", "-m", "handoff con pendiente real"], { cwd: repoRoot });
  await writeFile(
    pendingPath,
    "# Alcance verificable\n\nPendiente real de verificación Builder.\n\n- [ ] Revisión humana pendiente.\n",
    "utf8"
  );
}

async function buildMissionRuntime({ dataHome, repoRoot, memory, session, folEvents }) {
  return createKortMissionRuntime({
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
          const pending = await readFile(path.join(repoRoot, "tests/director-scope.md"), "utf8");
          const md = [
            "## Resumen ejecutivo",
            `Repo ${repoRoot}: handoff incompleto inspeccionado.`,
            "## Estado del handoff Builder",
            pending.includes("Revisión humana pendiente")
              ? "Pendiente real detectado en tests/director-scope.md"
              : "Sin pendiente marcado",
            "## Compuertas fail-closed verificadas",
            "Referencia verificable: tests/director-scope.md"
          ].join("\n\n");
          await writeFile(artifactPath, md, "utf8");
          return {
            executionMode: "test_double",
            ack: {
              received: true,
              providerId: "codex-cli",
              ackId: "integrada_real_run_01",
              receivedAt: new Date().toISOString(),
              durationMs: 18,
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
}

async function loopbackJson(baseUrl, credential, pathname, init = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      authorization: `Bearer ${credential}`,
      "content-type": "application/json",
      ...(init.headers ?? {})
    },
    signal: AbortSignal.timeout(30_000)
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

async function startKortStack({
  dataHome,
  repoRoot,
  memory,
  session,
  missionRuntime,
  directorBridge,
  kortiaFinance,
  loadFounder
}) {
  const credential = randomBytes(32).toString("hex");
  const server = await startConversationServer({
    host: "127.0.0.1",
    port: 0,
    credential,
    handle: {
      exportMemory: async () => memory.exportAll(),
      listMissions: async () => missionRuntime.listSnapshot(),
      approveMission: async (payload = {}) => {
        const res = await missionRuntime.approveAndLaunch({
          missionId: payload.missionId ?? null,
          approvedBy: payload.approvedBy ?? "Alberto (Kort Desktop)"
        });
        return { ok: res.ok, texto: res.text, mision: res.mission };
      },
      cancelMission: async (payload = {}) => {
        const res = await missionRuntime.cancelMission({ missionId: payload.missionId ?? null });
        return { ok: res.ok, texto: res.text, mision: res.mission };
      },
      directorStatus: async () => {
        const contexto = await directorBridge.gatherDirectorContext({
          loadFounder,
          missionRuntime,
          memory
        });
        const pendiente = directorBridge.identifyPendingDirectorTask(contexto, { project: "Kortia" });
        return { contexto, pendiente };
      },
      incorporateKortiaInvoice: async (payload = {}) => {
        const invoice = payload.factura ?? payload.invoice ?? payload;
        const incorporated = await kortiaFinance.incorporateInvoice(invoice);
        return {
          ok: true,
          texto: incorporated.explanation,
          kortia: incorporated.kortiaPayload,
          reciboFacturaSha256: incorporated.receipt.receiptSha256
        };
      },
      turn: async (text) =>
        reply({
          text,
          memory,
          session,
          loadFounder,
          missionRuntime,
          directorBridge,
          kortiaFinance,
          chat: null
        })
    }
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    server,
    credential,
    baseUrl,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

test("integrada ejecutable: director con repo git real, fail-closed y persistencia tras reinicio", async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), "kort-integrada-persist-"));
  const repoRoot = path.join(workspace, "git-repo");
  const dataHome = path.join(workspace, "data");
  await mkdir(repoRoot, { recursive: true });
  await initGitRepoWithPendingWork(repoRoot);

  const seal = await prepareSyntheticProfile(dataHome);
  const memory1 = await openMemory(dataHome, { seal });
  const session1 = await openSession(dataHome, { seal });
  const folEvents = [];
  const loadFounder = async () =>
    bundleFromRows([
      {
        proyecto: "Kortia",
        momento: "2026-12-18T10:00:00+01:00",
        estado: JSON.stringify(["Integración #37+#38 en curso.", []])
      }
    ]);

  const missionRuntime1 = await buildMissionRuntime({
    dataHome,
    repoRoot,
    memory: memory1,
    session: session1,
    folEvents
  });
  const directorBridge1 = createKortDirectorBridge({
    dataDir: path.join(dataHome, "director"),
    repoRoot,
    repoName: "Alv3ga/kort-model"
  });
  const wealthOsStub = await startWealthOsStubServer();
  const kortiaFinance1 = await createKortiaFinanceBridge({
    dataDir: path.join(dataHome, "kortia-finance"),
    wealthOsUrl: wealthOsStub.baseUrl,
    wealthOsCredential: wealthOsStub.token
  });

  const assessed = await directorBridge1.assessAndPropose({
    userRequest: "Revisar Kortia y encargar a Founder",
    project: "Kortia",
    loadFounder,
    missionRuntime: missionRuntime1,
    memory: memory1,
    routingRequest: { requiredCapabilities: ["repo_diagnostic"], externalAuthorized: true }
  });

  assert.equal(assessed.pendingTask.verifyHint, "builder_not_completed");
  assert.equal(assessed.mission.awaitingApproval, true);

  const blocked = directorBridge1.assertDispatchBlockedWithoutApproval(assessed.encargo);
  assert.equal(blocked.blocked, true);

  const stack1 = await startKortStack({
    dataHome,
    repoRoot,
    memory: memory1,
    session: session1,
    missionRuntime: missionRuntime1,
    directorBridge: directorBridge1,
    kortiaFinance: kortiaFinance1,
    loadFounder
  });

  const invoicePayload = {
    baseImposableCents: 80_000,
    vatRateBps: 2100,
    irpfRetentionBps: 0,
    category: "servicios_integracion",
    date: "2026-12-18",
    documentSourceId: "factura-integrada-37-38",
    documentOrigin: "test_fixture"
  };
  const invoiceRes = await loopbackJson(stack1.baseUrl, stack1.credential, "/kortia/factura", {
    method: "POST",
    body: JSON.stringify({ factura: invoicePayload })
  });
  assert.equal(invoiceRes.ok, true);
  const receiptSha256 = invoiceRes.body.reciboFacturaSha256;
  assert.match(receiptSha256, /^[a-f0-9]{64}$/);

  await stack1.close();
  missionRuntime1.close();
  await memory1.close();
  await session1.close();

  const memory2 = await openMemory(dataHome, { seal });
  const session2 = await openSession(dataHome, { seal });
  const missionRuntime2 = await buildMissionRuntime({
    dataHome,
    repoRoot,
    memory: memory2,
    session: session2,
    folEvents
  });
  const directorBridge2 = createKortDirectorBridge({
    dataDir: path.join(dataHome, "director"),
    repoRoot,
    repoName: "Alv3ga/kort-model"
  });
  const kortiaFinance2 = await createKortiaFinanceBridge({
    dataDir: path.join(dataHome, "kortia-finance"),
    wealthOsUrl: wealthOsStub.baseUrl,
    wealthOsCredential: wealthOsStub.token
  });

  const completed = await directorBridge2.continueAfterApproval({
    missionId: assessed.mission.missionId,
    approvedBy: "Alberto (test integrada)",
    missionRuntime: missionRuntime2,
    memory: memory2,
    waitForCompletion: true
  });

  assert.equal(completed.mission.state, MISSION_STATE.COMPLETED);
  const artifactSha256 =
    completed.mission.artifactSha256 ?? completed.mission.artifact?.sha256 ?? null;
  assert.match(artifactSha256, /^[a-f0-9]{64}$/);
  const gitSnap = await directorBridge2.readRepoGitSnapshot();
  assert.equal(gitSnap.available, true);
  assert.ok(gitSnap.dirty);

  const lessonSha256 = completed.lesson.lessonSha256;
  assert.match(lessonSha256, /^[a-f0-9]{64}$/);

  const stack2 = await startKortStack({
    dataHome,
    repoRoot,
    memory: memory2,
    session: session2,
    missionRuntime: missionRuntime2,
    directorBridge: directorBridge2,
    kortiaFinance: kortiaFinance2,
    loadFounder
  });

  const directorEstado = await loopbackJson(stack2.baseUrl, stack2.credential, "/director/estado", {
    method: "GET"
  });
  assert.equal(directorEstado.ok, true);
  assert.equal(directorEstado.body.pendiente.verifyHint, "builder_not_completed");
  assert.equal(directorEstado.body.contexto.git.dirty, true);

  const missions = await loopbackJson(stack2.baseUrl, stack2.credential, "/misiones", { method: "GET" });
  assert.equal(missions.ok, true);
  const latest = missions.body.latest;
  assert.equal(latest.missionId, assessed.mission.missionId);
  assert.equal(latest.state, MISSION_STATE.COMPLETED);
  assert.equal(latest.artifactSha256, artifactSha256);

  const history = JSON.parse(await readFile(path.join(dataHome, "director/director-history.json"), "utf8"));
  assert.ok(history.lessons.some((l) => l.lessonSha256 === lessonSha256));

  const entries = await kortiaFinance2.listEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].receiptSha256, receiptSha256);

  for (const expected of Object.values(DIRECTOR_STEP)) {
    const allSteps = [...assessed.steps, ...completed.steps].map((s) => s.step);
    assert.ok(allSteps.includes(expected), `falta paso director ${expected}`);
  }

  await stack2.close();
  missionRuntime2.close();
  await memory2.close();
  await session2.close();
  await wealthOsStub.close();
});

test("integrada ejecutable: Desktop loopback, #mission-approve y director/kortia coexisten", async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), "kort-integrada-desktop-"));
  const repoRoot = path.join(workspace, "git-repo");
  const dataHome = path.join(workspace, "data");
  await mkdir(repoRoot, { recursive: true });
  await initGitRepoWithPendingWork(repoRoot);

  const seal = await prepareSyntheticProfile(dataHome);
  const memory = await openMemory(dataHome, { seal });
  const session = await openSession(dataHome, { seal });
  const folEvents = [];
  const loadFounder = async () =>
    bundleFromRows([
      {
        proyecto: "Kortia",
        momento: "2026-12-18T11:00:00+01:00",
        estado: JSON.stringify(["Desktop + Director integrados.", []])
      }
    ]);

  const missionRuntime = await buildMissionRuntime({
    dataHome,
    repoRoot,
    memory,
    session,
    folEvents
  });
  const directorBridge = createKortDirectorBridge({
    dataDir: path.join(dataHome, "director"),
    repoRoot,
    repoName: "Alv3ga/kort-model"
  });
  const wealthOsStubDesktop = await startWealthOsStubServer();
  const kortiaFinance = await createKortiaFinanceBridge({
    dataDir: path.join(dataHome, "kortia-finance"),
    wealthOsUrl: wealthOsStubDesktop.baseUrl,
    wealthOsCredential: wealthOsStubDesktop.token
  });

  const stack = await startKortStack({
    dataHome,
    repoRoot,
    memory,
    session,
    missionRuntime,
    directorBridge,
    kortiaFinance,
    loadFounder
  });

  try {
    const client = createKortLoopbackClient({
      baseUrl: stack.baseUrl,
      credential: stack.credential
    });
    const controller = createCompanionController({ kortClient: client });

    const directorIntent = interpret(
      "Kort, revisa cómo va Kortia, comprueba Builder y encarga a Founder que continúe."
    );
    assert.equal(directorIntent.kind, "director-review");

    const propRes = await controller.sendQuickReply(
      "Kort, revisa cómo va Kortia, comprueba qué ha hecho Builder, identifica qué falta y encarga a Founder que continúe."
    );
    assert.equal(propRes.ok, true);
    assert.notEqual(propRes.fallo, true);

    let view = controller.getView();
    assert.equal(view.mission.awaitingApproval, true);
    assert.ok(view.mission.missionId);

    const approve = await controller.approvePendingMission(view.mission.missionId);
    assert.equal(approve.ok, true);

    const deadline = Date.now() + 20000;
    while (Date.now() <= deadline) {
      await controller.pollMissionUpdates();
      view = controller.getView();
      if (view.mission?.state === MISSION_STATE.COMPLETED) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(view.mission.state, MISSION_STATE.COMPLETED);

    const factura = await loopbackJson(stack.baseUrl, stack.credential, "/kortia/factura", {
      method: "POST",
      body: JSON.stringify({
        factura: {
          baseImposableCents: 25_000,
          vatRateBps: 2100,
          date: "2026-12-18",
          documentSourceId: "desktop-coexist-factura"
        }
      })
    });
    assert.equal(factura.ok, true);

    const estado = await loopbackJson(stack.baseUrl, stack.credential, "/director/estado", {
      method: "GET"
    });
    assert.equal(estado.ok, true);
    assert.ok(estado.body.contexto.missionSnapshot.latest);
    assert.equal(estado.body.contexto.missionSnapshot.latest.state, MISSION_STATE.COMPLETED);
  } finally {
    await stack.close();
    missionRuntime.close();
    await memory.close();
    await session.close();
    await wealthOsStubDesktop.close();
  }
});