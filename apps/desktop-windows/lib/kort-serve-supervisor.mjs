import { spawn } from "node:child_process";
import path from "node:path";
import { probeOllamaOrOffline, kortServeArgsForOllama } from "./ollama-runtime.mjs";
import { probeKortSalud, resolveKortHome, waitForKortLoopbackReady } from "./kort-home.mjs";
import { getKortRuntimeRoot, resolveKortModulePath } from "./kort-runtime-resolver.mjs";

function killProcessTree(child, platform = process.platform) {
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    if (platform === "win32" && child.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    /* ya terminado */
  }
}

/**
 * Arranca scripts/kort.mjs --serve con el Node embebido de Electron (ELECTRON_RUN_AS_NODE).
 * @returns {Promise<{ child: import("node:child_process").ChildProcess | null, started: boolean }>}
 */
export async function ensureKortServeSupervised(config, options = {}) {
  const execPath = options.execPath ?? process.execPath;
  const spawnImpl = options.spawn ?? spawn;
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = config.kortBaseUrl;

  const probeSalud = options.probeSalud ?? probeKortSalud;
  const waitReady = options.waitReady ?? waitForKortLoopbackReady;

  if (await probeSalud(baseUrl, fetchImpl)) {
    return { child: null, started: false };
  }

  const probe = await probeOllamaOrOffline(config, fetchImpl);
  const extra = kortServeArgsForOllama(config, probe.online, options.env ?? process.env);
  const kortScript = resolveKortModulePath("scripts/kort.mjs");
  const cwd = getKortRuntimeRoot();

  const child = spawnImpl(
    execPath,
    [kortScript, ...extra],
    {
      cwd,
      stdio: "ignore",
      windowsHide: true,
      env: {
        ...process.env,
        ...(options.env ?? {}),
        ELECTRON_RUN_AS_NODE: "1",
      },
    },
  );

  await new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });

  const ready = await waitReady({
    baseUrl,
    homeDir: resolveKortHome(options.env ?? process.env),
    maxMs: options.maxMs ?? 45_000,
    fetchImpl,
    credentialPath: options.credentialPath,
  });

  if (!ready.ok) {
    killProcessTree(child, options.platform ?? process.platform);
    throw new Error("Loopback Kort no listo (GET /salud + credencial)");
  }

  return { child, started: true };
}

export function stopKortServeSupervisor(child, platform = process.platform) {
  killProcessTree(child, platform);
}