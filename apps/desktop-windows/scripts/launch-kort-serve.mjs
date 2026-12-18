#!/usr/bin/env node
/**
 * Arranca el servidor loopback de Kort con modelo configurable (Ollama u offline).
 * No imprime credenciales ni rutas privadas.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDesktopConfig } from "../lib/desktop-config.mjs";
import { probeOllamaOrOffline, kortServeArgsForOllama } from "../lib/ollama-runtime.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const config = loadDesktopConfig();

const probe = await probeOllamaOrOffline(config);
if (!probe.online && probe.userMessage) {
  console.error(probe.userMessage);
  console.error("Se arrancará --no-model hasta que Ollama responda en 127.0.0.1:11434.");
}

const extra = kortServeArgsForOllama(config, probe.online);
const child = spawn(process.execPath, [path.join(ROOT, "scripts/kort.mjs"), ...extra], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...process.env },
});

child.on("exit", (code) => process.exit(code ?? 0));