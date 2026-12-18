import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const AVAILABILITY = Object.freeze({
  AVAILABLE: "available",
  UNAVAILABLE: "unavailable",
  EXHAUSTED: "exhausted",
  UNKNOWN: "unknown"
});

export const PRIVACY_CLASS = Object.freeze({
  LOCAL_ONLY: "local_only",
  EXTERNAL_AUTHORIZED: "external_authorized"
});

async function pathExists(filePath) {
  if (!filePath) return false;
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function defaultExec(command, args, options = {}) {
  const timeout = options.timeout ?? 6000;
  try {
    if (process.platform === "win32" && /\.ps1$/i.test(command)) {
      const { stdout, stderr } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", command, ...args],
        { timeout, windowsHide: true, maxBuffer: 256 * 1024 }
      );
      return { ok: true, exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
    }
    if (process.platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
      const { stdout, stderr } = await execFileAsync(
        "cmd.exe",
        ["/d", "/s", "/c", command, ...args],
        { timeout, windowsHide: true, maxBuffer: 256 * 1024 }
      );
      return { ok: true, exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
    }
    const { stdout, stderr } = await execFileAsync(command, args, {
      timeout,
      windowsHide: true,
      maxBuffer: 256 * 1024
    });
    return { ok: true, exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
  } catch (error) {
    return {
      ok: false,
      exitCode: typeof error?.code === "number" ? error.code : 1,
      stdout: String(error?.stdout ?? ""),
      stderr: String(error?.stderr ?? error?.message ?? "")
    };
  }
}

async function defaultWhich(binName) {
  const cmd = process.platform === "win32" ? "where.exe" : "which";
  const res = await defaultExec(cmd, [binName], { timeout: 4000 });
  if (!res.ok) return null;
  const first = res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return first ?? null;
}

function parseOllamaList(stdout) {
  const lines = String(stdout ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) return [];
  return lines.slice(1).map((line) => {
    const parts = line.split(/\s+/);
    const name = parts[0] ?? "";
    const size = parts.length >= 4 ? `${parts[2]} ${parts[3]}` : (parts[2] ?? "unknown");
    return {
      name,
      size,
      isCloudTag: /:cloud$/i.test(name)
    };
  }).filter((m) => m.name);
}

async function probeOllama(deps, nowIso) {
  const binary = await deps.which("ollama");
  if (!binary) {
    return {
      id: "ollama-local",
      label: "Ollama (local loopback)",
      kind: "local_model",
      interface: "http_local",
      availability: AVAILABILITY.UNAVAILABLE,
      privacyClass: PRIVACY_CLASS.LOCAL_ONLY,
      incrementalCostEur: 0,
      quotaStatus: "local_hardware",
      qualityTier: "local_small_medium",
      qualityScore: 68,
      reliabilityScore: 88,
      latencyScore: 85,
      capabilities: ["local_chat", "private_analysis", "repo_diagnostic", "structured_summary"],
      compatibility: "Windows 11 / RTX 5060 8GB (<=8B recomendado en VRAM)",
      verifiedAt: nowIso,
      evidence: { binary: null, localModels: [], reason: "ollama binary not found" }
    };
  }
  const versionRes = await deps.exec(binary, ["--version"], { timeout: 5000 });
  const listRes = await deps.exec(binary, ["list"], { timeout: 5000 });
  const models = listRes.ok ? parseOllamaList(listRes.stdout) : [];
  const localModels = models.filter((m) => !m.isCloudTag);
  const available = listRes.ok && localModels.length > 0;
  return {
    id: "ollama-local",
    label: "Ollama (local loopback 127.0.0.1:11434)",
    kind: "local_model",
    interface: "http_local",
    availability: available ? AVAILABILITY.AVAILABLE : AVAILABILITY.UNAVAILABLE,
    privacyClass: PRIVACY_CLASS.LOCAL_ONLY,
    incrementalCostEur: 0,
    quotaStatus: "local_hardware",
    qualityTier: "local_small_medium",
    qualityScore: 68,
    reliabilityScore: 90,
    latencyScore: 85,
    capabilities: ["local_chat", "private_analysis", "repo_diagnostic", "structured_summary"],
    compatibility: "Windows 11 / RTX 5060 8GB (local-first)",
    verifiedAt: nowIso,
    evidence: {
      binary,
      version: versionRes.ok ? versionRes.stdout.trim() : "unknown",
      localModelCount: localModels.length,
      localModels: localModels.map((m) => m.name).slice(0, 12),
      cloudTagModelsExcludedFromLocal: models.filter((m) => m.isCloudTag).map((m) => m.name)
    }
  };
}

async function probeCodex(deps, nowIso) {
  const candidates = [
    await deps.which("codex.cmd"),
    await deps.which("codex.ps1"),
    await deps.which("codex")
  ].filter(Boolean);
  const binary = candidates[0] ?? null;
  if (!binary) {
    return {
      id: "codex-cli",
      label: "OpenAI Codex CLI (ChatGPT Team)",
      kind: "coding_agent_cli",
      interface: "cli",
      availability: AVAILABILITY.UNAVAILABLE,
      privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
      incrementalCostEur: 0,
      quotaStatus: "unknown",
      qualityTier: "frontier_coding",
      qualityScore: 95,
      reliabilityScore: 92,
      latencyScore: 78,
      capabilities: [
        "repo_diagnostic",
        "coding_agent",
        "code_review",
        "security_audit",
        "architecture_diagnostic",
        "structured_summary"
      ],
      compatibility: "CLI non-interactive (`codex exec --sandbox read-only --json`)",
      verifiedAt: nowIso,
      evidence: { binary: null, authStatus: "unknown", reason: "codex binary not found" }
    };
  }

  const versionRes = await deps.exec(binary, ["--version"], { timeout: 6000 });
  const authRes = await deps.exec(binary, ["login", "status"], { timeout: 6000 });
  const combinedAuth = `${authRes.stdout}\n${authRes.stderr}`.trim();

  let availability = AVAILABILITY.UNKNOWN;
  let authState = "unknown";
  let quotaStatus = "unknown";

  if (authRes.ok && /logged in/i.test(combinedAuth)) {
    availability = AVAILABILITY.AVAILABLE;
    authState = /chatgpt/i.test(combinedAuth) ? "logged_in_chatgpt_plan" : "logged_in";
    quotaStatus = "included_plan_quota_unverified";
  } else if (/not logged in|unauthenticated|login required/i.test(combinedAuth)) {
    availability = AVAILABILITY.UNAVAILABLE;
    authState = "not_logged_in";
  } else if (/acceso denegado|access is denied|eperm/i.test(combinedAuth)) {
    availability = AVAILABILITY.UNKNOWN;
    authState = "unverified_in_sandbox";
  }

  return {
    id: "codex-cli",
    label: "OpenAI Codex CLI (ChatGPT Team)",
    kind: "coding_agent_cli",
    interface: "cli",
    availability,
    privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
    incrementalCostEur: 0,
    quotaStatus,
    qualityTier: "frontier_coding",
    qualityScore: 95,
    reliabilityScore: 92,
    latencyScore: 78,
    capabilities: ["repo_diagnostic", "coding_agent", "code_review", "structured_summary"],
    compatibility: "CLI non-interactive (`codex exec --sandbox read-only --json`)",
    verifiedAt: nowIso,
    evidence: {
      binary,
      version: versionRes.ok ? versionRes.stdout.trim() : "unknown",
      authState,
      exitCode: authRes.exitCode
    }
  };
}

async function probeCursorAgent(deps, nowIso) {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const candidatePaths = [
    await deps.which("agent"),
    path.join(localAppData, "cursor-agent", "agent.cmd"),
    path.join(localAppData, "cursor-agent", "agent.exe"),
    path.join(os.homedir(), ".local", "bin", "agent.cmd"),
    path.join(os.homedir(), ".local", "bin", "agent")
  ].filter(Boolean);

  let binary = null;
  for (const candidate of candidatePaths) {
    if (await deps.pathExists(candidate)) {
      binary = candidate;
      break;
    }
  }

  if (!binary) {
    return {
      id: "cursor-agent",
      label: "Cursor Agent CLI / Grok Build",
      kind: "coding_agent_cli",
      interface: "cli",
      availability: AVAILABILITY.UNKNOWN,
      privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
      incrementalCostEur: 0,
      quotaStatus: "unknown",
      qualityTier: "frontier_coding",
      qualityScore: 90,
      reliabilityScore: 86,
      latencyScore: 80,
      capabilities: ["repo_diagnostic", "coding_agent", "code_review", "structured_summary"],
      compatibility: "Headless CLI (`agent -p --output-format json --mode ask`)",
      verifiedAt: nowIso,
      evidence: { binary: null, authState: "unknown", reason: "agent binary not accessible or not installed" }
    };
  }

  const versionRes = await deps.exec(binary, ["--version"], { timeout: 6000 });
  const statusRes = await deps.exec(binary, ["status"], { timeout: 6000 });
  const combinedStatus = `${statusRes.stdout}\n${statusRes.stderr}`.trim();

  let availability = AVAILABILITY.UNKNOWN;
  let authState = "unknown";
  let quotaStatus = "unknown";

  if (/logged in/i.test(combinedStatus)) {
    availability = AVAILABILITY.AVAILABLE;
    // Never store user email/account identity in public inventory evidence.
    authState = "logged_in_cursor_plan";
    quotaStatus = "included_plan_quota_unverified";
  } else if (/not logged in|unauthenticated|login required|run .*login/i.test(combinedStatus)) {
    availability = AVAILABILITY.UNAVAILABLE;
    authState = "not_logged_in";
  } else if (/acceso denegado|access is denied|eperm/i.test(combinedStatus)) {
    availability = AVAILABILITY.UNKNOWN;
    authState = "unverified_in_sandbox";
  } else if (!versionRes.ok) {
    availability = AVAILABILITY.UNAVAILABLE;
    authState = "version_probe_failed";
  }

  return {
    id: "cursor-agent",
    label: "Cursor Agent CLI / Grok Build",
    kind: "coding_agent_cli",
    interface: "cli",
    availability,
    privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
    incrementalCostEur: 0,
    quotaStatus,
    qualityTier: "frontier_coding",
    qualityScore: 92,
    reliabilityScore: 88,
    latencyScore: 82,
    capabilities: [
      "repo_diagnostic",
      "coding_agent",
      "code_review",
      "ui_build",
      "workspace_planning",
      "structured_summary"
    ],
    compatibility: "Headless CLI (`agent -p --output-format json --mode ask`)",
    verifiedAt: nowIso,
    evidence: {
      binary,
      version: versionRes.ok ? versionRes.stdout.trim() : "unknown",
      authState,
      exitCode: statusRes.exitCode
    }
  };
}

async function probeGenericCli(deps, nowIso, spec) {
  const binary = await deps.which(spec.binName);
  const versionRes = binary ? await deps.exec(binary, ["--version"], { timeout: 5000 }) : null;
  return {
    id: spec.id,
    label: spec.label,
    kind: spec.kind,
    interface: "cli",
    availability: binary ? AVAILABILITY.UNKNOWN : AVAILABILITY.UNAVAILABLE,
    privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
    incrementalCostEur: spec.incrementalCostEur,
    quotaStatus: "unknown",
    qualityTier: spec.qualityTier,
    qualityScore: spec.qualityScore,
    reliabilityScore: spec.reliabilityScore,
    latencyScore: spec.latencyScore,
    capabilities: spec.capabilities,
    compatibility: spec.compatibility,
    verifiedAt: nowIso,
    evidence: {
      binary: binary ?? null,
      version: versionRes?.ok ? versionRes.stdout.trim() : "unknown",
      authState: binary ? "unknown_not_verified" : "binary_not_found"
    }
  };
}

/**
 * Generates a verifiable, honest inventory of available providers and adapters.
 * Unknown auth, quota, or connectivity is always marked "unknown" — never fabricated.
 */
export async function discoverProviderInventory(options = {}) {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const deps = {
    exec: options.exec ?? defaultExec,
    which: options.which ?? defaultWhich,
    pathExists: options.pathExists ?? pathExists
  };

  const [ollama, codex, cursorAgent, gemini, claude] = await Promise.all([
    probeOllama(deps, nowIso),
    probeCodex(deps, nowIso),
    probeCursorAgent(deps, nowIso),
    probeGenericCli(deps, nowIso, {
      id: "gemini-cli",
      label: "Gemini CLI (Google AI Pro / Antigravity)",
      kind: "coding_agent_cli",
      binName: "gemini",
      incrementalCostEur: 0,
      qualityTier: "frontier_general",
      qualityScore: 90,
      reliabilityScore: 84,
      latencyScore: 82,
      capabilities: ["repo_diagnostic", "coding_agent", "structured_summary"],
      compatibility: "CLI (`gemini`)"
    }),
    probeGenericCli(deps, nowIso, {
      id: "claude-cli",
      label: "Claude Code CLI (solo si plan incluido verificado)",
      kind: "coding_agent_cli",
      binName: "claude",
      incrementalCostEur: null, // Unknown cost unless verified included in plan
      qualityTier: "frontier_coding",
      qualityScore: 92,
      reliabilityScore: 85,
      latencyScore: 78,
      capabilities: ["repo_diagnostic", "coding_agent"],
      compatibility: "CLI (`claude`) — coste/plan no asumido"
    })
  ]);

  const declaredUnknowns = [
    {
      id: "google-ai-studio",
      label: "Google AI Studio",
      kind: "api",
      interface: "api",
      availability: AVAILABILITY.UNKNOWN,
      privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
      incrementalCostEur: null,
      quotaStatus: "unknown",
      qualityTier: "frontier_general",
      qualityScore: 88,
      reliabilityScore: 80,
      latencyScore: 85,
      capabilities: ["structured_summary"],
      compatibility: "API — cuotas por verificar, no asumidas",
      verifiedAt: nowIso,
      evidence: { reason: "not_probed_no_api_key_assumed" }
    },
    {
      id: "google-colab",
      label: "Google Colab",
      kind: "compute_notebook",
      interface: "web",
      availability: AVAILABILITY.UNKNOWN,
      privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
      incrementalCostEur: 0,
      quotaStatus: "unknown",
      qualityTier: "gpu_notebook",
      qualityScore: 75,
      reliabilityScore: 70,
      latencyScore: 50,
      capabilities: ["batch_training"],
      compatibility: "Notebook remoto — sin adaptador CLI headless verificado",
      verifiedAt: nowIso,
      evidence: { reason: "no_headless_adapter" }
    },
    {
      id: "github-mcp-ro",
      label: "GitHub MCP Read-Only (github-founder-ro)",
      kind: "mcp",
      interface: "mcp",
      availability: options.githubMcpRoVerified ? AVAILABILITY.AVAILABLE : AVAILABILITY.UNKNOWN,
      privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
      incrementalCostEur: 0,
      quotaStatus: options.githubMcpRoVerified ? "included_github_ro" : "unknown",
      qualityTier: "deterministic_tool",
      qualityScore: 100,
      reliabilityScore: 98,
      latencyScore: 95,
      capabilities: ["github_read_only"],
      compatibility: "MCP read-only (preserva compuertas del supervisor)",
      verifiedAt: nowIso,
      evidence: { readOnlyOnly: true }
    }
  ];

  const providers = [ollama, codex, cursorAgent, gemini, claude, ...declaredUnknowns];

  return {
    schema: "kort-provider-inventory-v1",
    generatedAt: nowIso,
    host: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version
    },
    budgetPolicy: {
      strictZeroExtraEur: true,
      maxIncrementalCostEur: 0
    },
    providers
  };
}
