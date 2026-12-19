import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { reply } from "../src/conversation.mjs";
import { interpret } from "../src/intents.mjs";
import { startConversationServer } from "../src/local-server.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { openSession } from "../src/session.mjs";
import {
  AVAILABILITY,
  MISSION_STATE,
  PRIVACY_CLASS,
  classifyMissionNeed,
  createKortMissionRuntime,
  discoverProviderInventory,
  selectMissionProvider,
  sha256Text
} from "../src/mission/index.mjs";
import { createKortLoopbackClient } from "../apps/desktop-windows/lib/kort-loopback-client.mjs";
import { createCompanionController } from "../apps/desktop-windows/lib/companion-controller.mjs";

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
        run_id: "0123456789abcdef0123456789abcdef",
        phase: "IMPLEMENTING",
        status: "ACTIVE",
        base_sha: "10322e7000000000000000000000000000000000",
        branch: "feat/kort-mission-01-operational-contract",
        ledger_path: "/tmp/fol/ledger.json",
        brief_dir: "/tmp/fol/brief"
      };
    },
    async recordEvidence({ folRunId, evidenceEnvelope }) {
      events.push({ step: "recordEvidence", folRunId, passed: evidenceEnvelope.verification?.passed });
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
      events.push({ step: "readStatus", folRunId });
      return { run_id: folRunId, phase: "COMPLETED", status: "COMPLETED" };
    }
  };
}

test("[UNIT/MOCK] intents conversacionales de misión reconocen propuesta, aprobación, estado y cancelación", () => {
  assert.equal(
    interpret("encarga a founder diagnosticar el puente Kort/Founder en Alv3ga/kort-model").kind,
    "mission-propose"
  );
  assert.equal(interpret("misión: audita los recibos del puente").kind, "mission-propose");
  assert.equal(interpret("aprobar misión").kind, "mission-approve");
  assert.equal(interpret("autorizo la misión msn_1234abcd").missionId, "msn_1234abcd");
  assert.equal(interpret("estado de la misión").kind, "mission-status");
  assert.equal(interpret("cancelar misión").kind, "mission-cancel");
  // Existing Founder intents remain intact
  assert.equal(interpret("estado de Founder").kind, "founder");
  assert.equal(interpret("prepara un borrador de delegación para Kort").kind, "founder-delegate");
});

test("[UNIT/MOCK] flujo conversacional completo Desktop -> Loopback -> Kort -> FOL -> Agente -> Kort", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-chat-desktop-"));
  const seal = await prepareSyntheticProfile(dir);
  const memory = await openMemory(dir, { seal });
  const session = await openSession(dir, { seal });
  const folEvents = [];

  const repoRoot = path.resolve(process.cwd());
  const missionRuntime = await createKortMissionRuntime({
    dataDir: path.join(dir, "missions"),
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
            "Diagnóstico verificado en src/founder-bridge.mjs y src/jobs/kort-jobs.mjs.",
            "## Estado del puente Kort-Founder",
            "Puente operativo conectado a FOL.",
            "## Compuertas fail-closed verificadas",
            "Todas las compuertas activas en src/mission/mission-orchestrator.mjs."
          ].join("\n\n");
          await writeFile(artifactPath, md, "utf8");
          return {
            executionMode: "test_double",
            ack: {
              received: true,
              providerId: "codex-cli",
              ackId: "thread_chat_e2e_01",
              receivedAt: new Date().toISOString(),
              durationMs: 42,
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
      turn: async (text) =>
        reply({
          text,
          memory,
          session,
          missionRuntime,
          founder: { source: "sample", title: "ok", disclaimer: "d" }
        })
    }
  });

  try {
    const port = server.address().port;
    const client = createKortLoopbackClient({
      baseUrl: `http://127.0.0.1:${port}`,
      credential
    });
    const controller = createCompanionController({ kortClient: client });

    // 1. User talks to Kort in desktop window -> proposal stops fail-closed at awaiting_approval
    const propRes = await controller.sendQuickReply(
      "encarga a founder diagnosticar el puente Kort/Founder en Alv3ga/kort-model"
    );
    assert.equal(propRes.ok, true);
    const view1 = controller.getView();
    assert.equal(view1.mission.awaitingApproval, true);
    assert.equal(view1.mission.provider, "codex-cli");
    assert.equal(folEvents.length, 0); // FOL/Agent NOT invoked before approval!

    // 2. User authorizes from Kort window button/action -> launches async FOL + Agent execution
    const appRes = await controller.approvePendingMission(view1.mission.missionId);
    assert.equal(appRes.ok, true);

    // 3. Desktop polls live updates until a terminal state. The ledger write of
    // COMPLETED and the founder memory persist happen after VERIFYING; a fixed
    // 40×25 ms window races on Windows when rename/read or I/O is slower.
    const terminal = new Set([
      MISSION_STATE.COMPLETED,
      MISSION_STATE.FAILED,
      MISSION_STATE.BLOCKED,
      MISSION_STATE.CANCELLED
    ]);
    const deadline = Date.now() + 15_000;
    let finalView = controller.getView();
    while (Date.now() < deadline) {
      await controller.pollMissionUpdates();
      finalView = controller.getView();
      if (terminal.has(finalView.mission?.state)) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.equal(finalView.mission.state, MISSION_STATE.COMPLETED);
    assert.equal(finalView.mission.folRunId, "0123456789abcdef0123456789abcdef");
    assert.equal(finalView.mission.folVerifiedByCli, true);
    assert.equal(finalView.mission.ackId, "thread_chat_e2e_01");
    assert.match(finalView.bubble.text, /COMPLETADA/);
    assert.deepEqual(
      folEvents.map((e) => e.step),
      ["beginRun", "recordEvidence", "recordDecision", "readStatus"]
    );

    // 4. Verified summary persisted in Kort memory under namespace 'founder'
    let memories = memory.list({ namespace: "founder" });
    while (Date.now() < deadline && memories.length !== 1) {
      await new Promise((r) => setTimeout(r, 25));
      memories = memory.list({ namespace: "founder" });
    }
    assert.equal(memories.length, 1);
    assert.match(memories[0].valor, /thread_chat_e2e_01/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    missionRuntime.close();
    await memory.close();
    await session.close();
  }
});

test("[UNIT/MOCK] requireFolAuthority=true bloquea fail-closed si FOL no está disponible", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-fol-missing-"));
  const runtime = await createKortMissionRuntime({
    dataDir: dir,
    repoRoot: process.cwd(),
    inventory: fakeInventory(),
    folAuthority: { info: { available: false, mode: "unavailable", reason: "sin FOL" } },
    requireFolAuthority: true,
    adapters: {
      "codex-cli": {
        providerId: "codex-cli",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        executionMode: "test_double",
        async dispatch() {
          throw new Error("no debe ejecutarse sin FOL");
        }
      }
    }
  });
  try {
    const p = await runtime.proposeFromChat("diagnostica el puente");
    const launched = await runtime.approveAndLaunch({ missionId: p.mission.missionId });
    await assert.rejects(() => launched.waitForCompletion(), /FOL_AUTHORITY_UNAVAILABLE/);
  } finally {
    runtime.close();
  }
});

test("[UNIT/MOCK] Kort elige automáticamente según necesidad y hace fallback si un agente está agotado", async () => {
  // 1. Probe cursor-agent parses Logged in without leaking email
  const probed = await discoverProviderInventory({
    which: async (bin) => (bin === "agent" ? "C:\\cursor-agent\\agent.cmd" : null),
    pathExists: async (p) => p === "C:\\cursor-agent\\agent.cmd",
    exec: async (_cmd, args) => {
      if (args[0] === "--version") return { ok: true, exitCode: 0, stdout: "2026.12.15", stderr: "" };
      if (args[0] === "status") {
        return { ok: true, exitCode: 0, stdout: "✓ Logged in as private@example.com\n", stderr: "" };
      }
      return { ok: false, exitCode: 1, stdout: "", stderr: "" };
    }
  });
  const cursorProv = probed.providers.find((p) => p.id === "cursor-agent");
  assert.equal(cursorProv.availability, AVAILABILITY.AVAILABLE);
  assert.equal(cursorProv.evidence.authState, "logged_in_cursor_plan");
  assert.equal(JSON.stringify(cursorProv).includes("private@example.com"), false);

  // 2. Pool with all 3 real verified providers
  const pool = {
    providers: [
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
        capabilities: ["repo_diagnostic", "coding_agent", "security_audit", "architecture_diagnostic"]
      },
      {
        id: "cursor-agent",
        privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
        availability: AVAILABILITY.AVAILABLE,
        incrementalCostEur: 0,
        quotaStatus: "included_plan",
        qualityScore: 92,
        reliabilityScore: 88,
        latencyScore: 82,
        capabilities: ["repo_diagnostic", "coding_agent", "ui_build", "workspace_planning"]
      }
    ]
  };

  // Private/fiscal need -> always ollama-local
  const privNeed = classifyMissionNeed("revisa mis facturas fiscales de este trimestre");
  const privPick = selectMissionProvider(pool, privNeed);
  assert.equal(privPick.selected.id, "ollama-local");

  // UI/desktop need -> Kort picks cursor-agent automatically
  const uiNeed = classifyMissionNeed("revisa la interfaz visual de la ventana de escritorio");
  const uiPick = selectMissionProvider(pool, uiNeed);
  assert.equal(uiPick.selected.id, "cursor-agent");

  // Bridge/architecture diagnostic -> Kort picks codex-cli automatically
  const archNeed = classifyMissionNeed("diagnostica el puente Kort/Founder en Alv3ga/kort-model");
  const archPick = selectMissionProvider(pool, archNeed);
  assert.equal(archPick.selected.id, "codex-cli");

  // Fallback: if codex-cli is exhausted, Kort automatically picks cursor-agent!
  const fallbackPool = {
    providers: pool.providers.map((p) =>
      p.id === "codex-cli" ? { ...p, availability: AVAILABILITY.EXHAUSTED, quotaStatus: "exhausted" } : p
    )
  };
  const fallbackPick = selectMissionProvider(fallbackPool, archNeed);
  assert.equal(fallbackPick.decision, "select");
  assert.equal(fallbackPick.selected.id, "cursor-agent");
});
