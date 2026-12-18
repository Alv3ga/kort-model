#!/usr/bin/env node
/**
 * Arranque unificado (Windows 11): servidor loopback Kort + ventana Electron.
 * Una instancia de UI (Electron requestSingleInstanceLock); el servicio es hijo de este proceso.
 */
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDesktopConfig } from "../apps/desktop-windows/lib/desktop-config.mjs";
import { probeOllamaOrOffline, kortServeArgsForOllama } from "../apps/desktop-windows/lib/ollama-runtime.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DESKTOP_DIR = path.join(ROOT, "apps/desktop-windows");
const config = loadDesktopConfig();

async function waitForCredential(maxMs = 45_000) {
  const home = process.env.KORT_HOME || path.join(os.homedir(), ".kort-local");
  const file = path.join(home, "credencial.txt");
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    try {
      await access(file);
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return false;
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
  console.log("Paso 1: servidor local…");

  const serveChild = await spawnServe();
  const credOk = await waitForCredential();
  if (!credOk) {
    console.error(
      "Advertencia: credencial loopback no detectada a tiempo; la UI puede arrancar en modo degradado hasta que el servidor responda.",
    );
  }

  console.log("Paso 2: ventana Electron (cierra la ventana → bandeja; Salir desde bandeja detiene todo).");
  const electronChild = spawnElectron();

  let shuttingDown = false;
  const shutdown = (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      serveChild.kill("SIGTERM");
    } catch {
      /* ya terminado */
    }
    process.exit(code);
  };

  electronChild.on("exit", (code) => shutdown(code ?? 0));
  serveChild.on("exit", (code) => {
    if (!shuttingDown) {
      console.error("Servidor Kort terminó inesperadamente.");
      shutdown(code ?? 1);
    }
  });
  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});