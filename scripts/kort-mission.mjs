#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import {
  HUMAN_APPROVAL_SOURCE,
  SENSITIVITY,
  createCodexCliAdapter,
  createCursorAgentAdapter,
  createFolAuthority,
  createMissionOrchestrator,
  createOllamaLocalAdapter,
  discoverFolAuthority,
  discoverProviderInventory,
  formatKortMissionReport
} from "../src/mission/index.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function arg(name, fallback = "") {
  const idx = process.argv.indexOf(name);
  if (idx < 0) return fallback;
  const val = process.argv[idx + 1];
  if (!val || val.startsWith("--")) return fallback;
  return val;
}

function buildDiagnosticPrompt() {
  return [
    "Tarea de diagnóstico técnico de SOLO LECTURA sobre el repositorio público Alv3ga/kort-model.",
    "NO modifiques ningún archivo del repositorio, NO ejecutes git push/merge ni comandos de escritura.",
    "Inspecciona específicamente el estado actual del puente Kort/Founder y la capa de jobs/misión:",
    "- src/founder-bridge.mjs",
    "- src/founder-structured.mjs",
    "- src/founder-status.mjs",
    "- src/jobs/kort-jobs.mjs",
    "- src/mission/mission-orchestrator.mjs",
    "Produce un informe técnico reproducible y conciso en Markdown con las siguientes secciones exactas:",
    "1. ## Resumen ejecutivo",
    "2. ## Estado del puente Kort-Founder",
    "3. ## Compuertas fail-closed verificadas",
    "4. ## Riesgos o huecos concretos observados",
    "Cita únicamente rutas reales de archivos presentes en el repositorio y hechos verificables."
  ].join("\n");
}

async function main() {
  const subcommand = process.argv[2] ?? "inventory";
  const jsonOutput = process.argv.includes("--json");

  if (subcommand === "inventory") {
    const inventory = await discoverProviderInventory({
      githubMcpRoVerified: process.argv.includes("--github-mcp-verified")
    });
    if (jsonOutput) {
      console.log(JSON.stringify(inventory, null, 2));
    } else {
      console.log(`Inventario de proveedores (${inventory.generatedAt}) — Tope: 0 EUR incremental`);
      for (const p of inventory.providers) {
        console.log(
          `- ${p.id} | avail=${p.availability} | privacy=${p.privacyClass} | cost=${p.incrementalCostEur ?? "unknown"} EUR | quota=${p.quotaStatus} | ver=${p.evidence?.version ?? "n/a"}`
        );
      }
    }
    return;
  }

  if (subcommand === "run-diagnostic") {
    const repoRoot = path.resolve(arg("--repo", ROOT));
    const dataDir = path.resolve(arg("--data-dir", path.join(ROOT, ".kort-mission-run")));
    const kortHome = arg("--kort-home", "");
    const approveBy = arg("--approve-by", "");
    const preferredProvider = arg("--provider", "") || null;
    const idempotencyKey = arg("--idempotency-key", "") || undefined;
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    await mkdir(dataDir, { recursive: true });
    const inventory = await discoverProviderInventory();
    await writeFile(path.join(dataDir, "provider-inventory.json"), JSON.stringify(inventory, null, 2), "utf8");

    const codexProvider = inventory.providers.find((p) => p.id === "codex-cli");
    const cursorProvider = inventory.providers.find((p) => p.id === "cursor-agent");
    const folInfo = await discoverFolAuthority();
    const folAuthority = folInfo.available
      ? await createFolAuthority({ discovered: folInfo, dataDir })
      : { info: folInfo };

    const orchestrator = await createMissionOrchestrator({
      dataDir,
      preferSqlite: true,
      folAuthority,
      adapters: {
        "codex-cli": createCodexCliAdapter({
          binary: codexProvider?.evidence?.binary ?? undefined,
          reasoningEffort: "low",
          timeoutMs: 180000
        }),
        "cursor-agent": createCursorAgentAdapter({
          binary: cursorProvider?.evidence?.binary ?? undefined,
          timeoutMs: 180000
        }),
        "ollama-local": createOllamaLocalAdapter({
          model: "qwen3.5:4b",
          timeoutMs: 120000
        })
      }
    });

    try {
      const { mission: proposed, deduplicated } = await orchestrator.proposeMission({
        contractInput: {
          objective:
            "Diagnóstico read-only del puente Kort/Founder en el repositorio público Alv3ga/kort-model y generación de informe técnico reproducible",
          sensitivity: SENSITIVITY.PUBLIC_AUTHORIZED,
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
          idempotencyKey,
          acceptanceCriteria: {
            minBytes: 250,
            requiredSections: [
              "Resumen ejecutivo",
              "Estado del puente Kort-Founder",
              "Compuertas fail-closed verificadas"
            ],
            verifyRepoFileRefs: true,
            minRepoFileRefs: 3
          }
        },
        inventory,
        routingRequest: {
          requiredCapabilities: ["repo_diagnostic"],
          externalAuthorized: true,
          preferredProviderId: preferredProvider
        }
      });

      if (proposed.state === "abstained") {
        const out = {
          phase: "abstained",
          deduplicated,
          mission: proposed,
          kortSummary: formatKortMissionReport(proposed)
        };
        console.log(jsonOutput ? JSON.stringify(out, null, 2) : out.kortSummary);
        process.exitCode = 2;
        return;
      }

      // If no explicit human approval was supplied, stop fail-closed and present scope.
      if (!approveBy && proposed.state === "awaiting_approval") {
        const out = {
          phase: "awaiting_approval",
          deduplicated,
          missionId: proposed.contract.missionId,
          scopeHash: proposed.contract.scopeHash,
          scope: proposed.contract.scope,
          routing: proposed.routing,
          message:
            "Compuerta fail-closed activa: presenta este alcance al propietario y relanza con --approve-by <propietario> tras aprobación explícita."
        };
        console.log(jsonOutput ? JSON.stringify(out, null, 2) : JSON.stringify(out, null, 2));
        return;
      }

      if (proposed.state === "awaiting_approval") {
        await orchestrator.approveMission(proposed.contract.missionId, {
          source: HUMAN_APPROVAL_SOURCE,
          approvedBy: approveBy,
          approvedAt: new Date().toISOString(),
          scopeHash: proposed.contract.scopeHash,
          expiresAt
        });
      }

      const selectedId = proposed.routing.selected.id;
      const dispatched = await orchestrator.dispatchMission(proposed.contract.missionId, {
        tool: `${selectedId}:read-only-diagnostic`,
        repo: "Alv3ga/kort-model",
        repoRoot,
        targetPaths: [
          "src/founder-bridge.mjs",
          "src/founder-structured.mjs",
          "src/founder-status.mjs",
          "src/jobs/kort-jobs.mjs",
          "src/mission/mission-orchestrator.mjs"
        ],
        requestedEffects: ["read_repo", "write_diagnostic_report_artifact"],
        prompt: buildDiagnosticPrompt()
      });

      // Return verified summary back into Kort session + memory (synthetic/isolated home when provided)
      let kortReceipt = null;
      if (kortHome) {
        const resolvedKortHome = path.resolve(kortHome);
        const seal = await prepareSyntheticProfile(resolvedKortHome);
        const memory = await openMemory(resolvedKortHome, { seal });
        const session = await openSession(resolvedKortHome, { seal });
        try {
          const summaryText = dispatched.mission.kortReturnSummary;
          await session.add("user", `Diagnóstico Kort/Founder misión ${dispatched.mission.contract.missionId}`);
          await session.add("assistant", summaryText);
          const saved = await memory.remember(
            `Misión ${dispatched.mission.contract.missionId} (${dispatched.mission.state}): proveedor=${selectedId}, ack=${dispatched.mission.ack?.ackId ?? "none"}, sha256=${dispatched.mission.artifact?.sha256 ?? "none"}`,
            "founder-mission-return",
            { namespace: "founder", lang: "es" }
          );
          kortReceipt = saved.receipt;
        } finally {
          await memory.close();
          await session.close();
        }
      }

      const resultPayload = {
        phase: dispatched.mission.state,
        deduplicated: dispatched.deduplicated,
        missionId: dispatched.mission.contract.missionId,
        kortJobId: dispatched.mission.kortJobId,
        provider: selectedId,
        executionMode: dispatched.mission.lastDispatch?.executionMode ?? null,
        ack: dispatched.mission.ack,
        artifact: dispatched.mission.artifact,
        verification: dispatched.mission.verification,
        folEvidenceEnvelope: dispatched.mission.folEvidenceEnvelope,
        kortReceipt,
        kortSummary: dispatched.mission.kortReturnSummary
      };

      await writeFile(
        path.join(dataDir, "mission-e2e-result.json"),
        JSON.stringify(resultPayload, null, 2),
        "utf8"
      );

      console.log(jsonOutput ? JSON.stringify(resultPayload, null, 2) : resultPayload.kortSummary);
      if (dispatched.mission.state !== "completed") {
        process.exitCode = 1;
      }
    } finally {
      orchestrator.close();
    }
    return;
  }

  console.error("Uso: node scripts/kort-mission.mjs [inventory|run-diagnostic] [--json]");
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err?.message ?? err);
  process.exitCode = 1;
});
