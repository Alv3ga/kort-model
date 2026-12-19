import { execFileSync } from "node:child_process";
import os from "node:os";

function runCommand(command, args, { cwd, exec = execFileSync } = {}) {
  try {
    return String(
      exec(command, args, {
        cwd,
        encoding: "utf8",
        timeout: 5000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"]
      })
    ).trim();
  } catch {
    return null;
  }
}

export function parseNvidiaSmi(output) {
  if (!output) return null;
  const gpus = output
    .split(/\r?\n/)
    .map(line => line.split(",").map(part => part.trim()))
    .filter(parts => parts.length >= 4 && parts[0])
    .map(([name, total, used, driver]) => ({
      name,
      memoryTotalMiB: Number.isFinite(Number(total)) ? Number(total) : null,
      memoryUsedMiB: Number.isFinite(Number(used)) ? Number(used) : null,
      driverVersion: driver
    }));
  return gpus.length ? gpus : null;
}

export function queryGpu({ exec } = {}) {
  return parseNvidiaSmi(
    runCommand(
      "nvidia-smi",
      ["--query-gpu=name,memory.total,memory.used,driver_version", "--format=csv,noheader,nounits"],
      { exec }
    )
  );
}

// Host name, user name and absolute paths are deliberately not recorded.
export function collectHardware({ exec } = {}) {
  const cpus = os.cpus();
  return {
    platform: process.platform,
    osType: os.type(),
    osRelease: os.release(),
    osVersion: typeof os.version === "function" ? os.version() : null,
    arch: process.arch,
    cpuModel: cpus[0]?.model?.trim() || null,
    cpuLogicalCores: cpus.length || null,
    totalMemoryMiB: Math.round(os.totalmem() / 1048576),
    gpus: queryGpu({ exec })
  };
}

export function collectGit(repoDir, { exec, env = process.env } = {}) {
  const sha = env.KORT_LAB_COMMIT || runCommand("git", ["rev-parse", "HEAD"], { cwd: repoDir, exec });
  const branch = runCommand("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repoDir, exec });
  const status = runCommand("git", ["status", "--porcelain", "--", "lab/evaluacion-v1"], { cwd: repoDir, exec });
  return {
    sha: sha && /^[0-9a-f]{40}$/i.test(sha) ? sha.toLowerCase() : null,
    branch: branch || null,
    labDirty: status === null ? null : status.length > 0,
    source: env.KORT_LAB_COMMIT ? "KORT_LAB_COMMIT" : "git"
  };
}

export function collectRuntime() {
  return { node: process.version, v8: process.versions.v8 };
}

export function processResources() {
  const usage = process.resourceUsage();
  return {
    maxRssMiB: Math.round(usage.maxRSS / 1024),
    userCpuMs: Math.round(usage.userCPUTime / 1000),
    systemCpuMs: Math.round(usage.systemCPUTime / 1000)
  };
}
