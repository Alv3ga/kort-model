import { execFile } from "node:child_process";
import { access, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const HELPER_SCRIPT = path.resolve(THIS_DIR, "../../scripts/fol-governance-helper.py");

async function fileExists(p) {
  if (!p) return false;
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function runPython(pythonBin, args, timeout = 20000) {
  try {
    const { stdout, stderr } = await execFileAsync(pythonBin, args, {
      timeout,
      windowsHide: true,
      maxBuffer: 512 * 1024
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

function parseLastJson(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const idx = raw.indexOf("{");
    if (idx >= 0) {
      try {
        return JSON.parse(raw.slice(idx));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Discovers real Founder Operator Loop (FOL) runtime on the host.
 * Never fabricates FOL availability; returns explicit status + paths.
 */
export async function discoverFolAuthority(options = {}) {
  const env = options.env ?? process.env;
  const home = os.homedir();
  const repoCandidates = [
    options.folRepo,
    env.KORT_FOL_REPO,
    path.join(home, "dev", "founder-control")
  ].filter(Boolean);

  const pythonCandidates = [
    options.pythonBin,
    env.KORT_FOL_PYTHON,
    path.join(home, "dev", "founder-control-audit-venv", "Scripts", "python.exe"),
    path.join(home, "dev", "founder-control-audit-venv", "bin", "python")
  ].filter(Boolean);

  let folRepo = null;
  let folCli = null;
  for (const candidate of repoCandidates) {
    const cli = path.join(candidate, "scripts", "run_founder_operator_loop.py");
    if (await fileExists(cli)) {
      folRepo = path.resolve(candidate);
      folCli = path.resolve(cli);
      break;
    }
  }

  let pythonBin = null;
  for (const py of pythonCandidates) {
    if (await fileExists(py)) {
      pythonBin = path.resolve(py);
      break;
    }
  }

  const helperExists = await fileExists(HELPER_SCRIPT);
  const available = Boolean(folRepo && folCli && pythonBin && helperExists);

  return {
    available,
    mode: available ? "fol_real_cli" : "unavailable",
    folRepo,
    folCli,
    pythonBin,
    helperScript: helperExists ? HELPER_SCRIPT : null,
    reason: available
      ? "Founder Operator Loop (FOL) verificado en host."
      : `FOL no disponible en host (folRepo=${Boolean(folRepo)}, pythonBin=${Boolean(pythonBin)})`
  };
}

/**
 * Creates a real Founder/FOL governance authority adapter.
 * Delegates run locking, path authorization, state transitions, ledger, operator brief,
 * and human-gate closure to `founder-control`'s actual FOL runtime and CLI.
 */
export async function createFolAuthority(options = {}) {
  const info = options.discovered ?? (await discoverFolAuthority(options));
  const execPy = options.runPython ?? runPython;
  const runsRoot = path.resolve(options.runsRoot ?? path.join(options.dataDir ?? ".", "fol-runs"));

  function assertAvailable() {
    if (!info.available) {
      const err = new Error(`FOL_AUTHORITY_UNAVAILABLE: ${info.reason}`);
      err.code = "FOL_AUTHORITY_UNAVAILABLE";
      throw err;
    }
  }

  return {
    info,
    runsRoot,
    async beginRun({ repoRoot, jobId, providerId, allowedPaths = [], targetPaths = [], maxIterations = 2, costBudget = 0 }) {
      assertAvailable();
      await mkdir(runsRoot, { recursive: true });
      const args = [
        info.helperScript,
        "--fol-repo",
        info.folRepo,
        "begin",
        "--repo-root",
        path.resolve(repoRoot),
        "--runs-root",
        runsRoot,
        "--job-id",
        jobId,
        "--provider-id",
        providerId,
        "--max-iterations",
        String(maxIterations),
        "--cost-budget",
        String(costBudget)
      ];
      for (const p of allowedPaths) args.push("--allowed-path", p);
      for (const t of targetPaths) args.push("--target-path", t);

      const res = await execPy(info.pythonBin, args, 20000);
      const parsed = parseLastJson(res.stdout) ?? parseLastJson(res.stderr);
      if (!res.ok || !parsed?.ok) {
        const err = new Error(
          `FOL_GOVERNANCE_BLOCKED: ${parsed?.error ?? res.stderr ?? "beginRun fallido"}`
        );
        err.code = "FOL_GOVERNANCE_BLOCKED";
        throw err;
      }
      return parsed;
    },

    async recordEvidence({ repoRoot, folRunId, evidenceEnvelope }) {
      assertAvailable();
      const tmpEvidence = path.join(runsRoot, folRunId, "_evidence_input.json");
      await writeFile(tmpEvidence, JSON.stringify(evidenceEnvelope, null, 2), "utf8");
      const args = [
        info.helperScript,
        "--fol-repo",
        info.folRepo,
        "record-evidence",
        "--repo-root",
        path.resolve(repoRoot),
        "--runs-root",
        runsRoot,
        "--run-id",
        folRunId,
        "--evidence-file",
        tmpEvidence
      ];
      const res = await execPy(info.pythonBin, args, 20000);
      const parsed = parseLastJson(res.stdout) ?? parseLastJson(res.stderr);
      if (!res.ok || !parsed?.ok) {
        const err = new Error(
          `FOL_GOVERNANCE_BLOCKED: ${parsed?.error ?? res.stderr ?? "recordEvidence fallido"}`
        );
        err.code = "FOL_GOVERNANCE_BLOCKED";
        throw err;
      }
      return parsed;
    },

    async recordDecision({ repoRoot, folRunId, decision }) {
      assertAvailable();
      if (decision !== "COMPLETE" && decision !== "STOP") {
        throw new Error(`Decisión FOL no válida: ${decision}`);
      }
      const args = [
        info.folCli,
        "--repo-root",
        path.resolve(repoRoot),
        "--runs-root",
        runsRoot,
        "record-decision",
        folRunId,
        decision,
        "--json"
      ];
      const res = await execPy(info.pythonBin, args, 20000);
      const parsed = parseLastJson(res.stdout) ?? parseLastJson(res.stderr);
      if (!res.ok || !parsed?.run_id) {
        const err = new Error(
          `FOL_DECISION_BLOCKED: ${res.stderr || res.stdout || "record-decision fallido"}`
        );
        err.code = "FOL_DECISION_BLOCKED";
        throw err;
      }
      return parsed;
    },

    async readStatus({ repoRoot, folRunId }) {
      assertAvailable();
      const args = [
        info.folCli,
        "--repo-root",
        path.resolve(repoRoot),
        "--runs-root",
        runsRoot,
        "status",
        folRunId,
        "--json"
      ];
      const res = await execPy(info.pythonBin, args, 15000);
      const parsed = parseLastJson(res.stdout);
      if (!res.ok || !parsed?.run_id) {
        const err = new Error(`FOL_STATUS_FAILED: ${res.stderr || res.stdout}`);
        err.code = "FOL_STATUS_FAILED";
        throw err;
      }
      return parsed;
    }
  };
}
