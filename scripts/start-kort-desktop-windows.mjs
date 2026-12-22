#!/usr/bin/env node
/**
 * Arranque unificado (Windows 11): servidor loopback Kort + ventana Electron.
 * Una instancia de UI (Electron requestSingleInstanceLock); el servicio es hijo de este proceso.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDesktopConfig } from "../apps/desktop-windows/lib/desktop-config.mjs";
import { probeOllamaOrOffline, kortServeArgsForOllama } from "../apps/desktop-windows/lib/ollama-runtime.mjs";
import {
  probeKortSalud,
  resolveKortHome,
  waitForKortLoopbackReady,
} from "../apps/desktop-windows/lib/kort-home.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DESKTOP_DIR = path.join(ROOT, "apps/desktop-windows");
const config = loadDesktopConfig();

function killProcessTree(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    if (process.platform === "win32" && child.pid) {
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

function spawnServe() {
  return new Promise((resolve, reject) => {
    probeOllamaOrOffline(config).then((probe) => {
      if (!probe.online && probe.userMessage) {
        console.error(probe.userMessage);
      }
      const extra = kortServeArgsForOllama(config, probe.online);
      const child = spawn(
        process.execPath,
        [path.join(ROOT, "scripts/kort.mjs"), ...extra],
        { cwd: ROOT, stdio: "inherit", env: { ...process.env } },
      );
      child.on("error", reject);
      child.on("spawn", () => resolve(child));
    }).catch(reject);
  });
}

function spawnElectron() {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  return spawn(npmCmd, ["start"], {
    cwd: DESKTOP_DIR,
    stdio: "inherit",
    env: { ...process.env },
    shell: process.platform === "win32",
  });
}

async function main() {
  console.log("Kort Desktop unificado v1 (servicio + ventana)");
  console.log(`Modelo: ${config.model}; loopback ${config.kortBaseUrl}`);
  const home = resolveKortHome();
  console.log(`Perfil Kort: ${home}`);

  let serveChild = null;
  const existing = await probeKortSalud(config.kortBaseUrl);
  if (existing) {
    console.log("Paso 1: servidor loopback ya activo en este equipo; se reutiliza la instancia.");
  } else {
    console.log("Paso 1: servidor local…");
    serveChild = await spawnServe();
  }

  const ready = await waitForKortLoopbackReady({
    baseUrl: config.kortBaseUrl,
    homeDir: home,
  });
  if (!ready.ok) {
    console.error(
      "Advertencia: loopback no listo a tiempo (GET /salud + credencial válida); la UI puede arrancar degradada.",
    );
  }

  console.log("Paso 2: ventana Electron (cierra la ventana → bandeja; Salir desde bandeja detiene todo).");
  const electronChild = spawnElectron();

  let shuttingDown = false;
  const shutdown = (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    killProcessTree(electronChild);
    if (serveChild) killProcessTree(serveChild);
    process.exit(code);
  };

  electronChild.on("exit", (code) => shutdown(code ?? 0));
  if (serveChild) {
    serveChild.on("exit", (code) => {
      if (!shuttingDown) {
        console.error("Servidor Kort terminó inesperadamente.");
        shutdown(code ?? 1);
      }
    });
  }
  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});