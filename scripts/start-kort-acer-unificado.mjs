#!/usr/bin/env node
/**
 * Arranque unificado (Windows 11 / Acer): servidor loopback Kort + instrucciones Desktop.
 * Sin credenciales en stdout; solo fixtures sintéticas en repo público.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDesktopConfig } from "../apps/desktop-windows/lib/desktop-config.mjs";
import { probeOllamaOrOffline, kortServeArgsForOllama } from "../apps/desktop-windows/lib/ollama-runtime.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = loadDesktopConfig();

const probe = await probeOllamaOrOffline(config);
console.log("Kort Acer unificado v0");
console.log(`Modelo configurado: ${config.model} (Ollama ${probe.online ? "en línea" : "offline → --no-model"})`);
if (!probe.online && probe.userMessage) {
  console.error(probe.userMessage);
}

const extra = kortServeArgsForOllama(config, probe.online);
console.log("Paso 1: servidor local en 127.0.0.1:" + config.kortPort + " (este proceso).");
console.log("Paso 2 (otra terminal, en apps/desktop-windows): npm install && npm start");
console.log("Smoke: preguntar «¿Cómo van mis proyectos?» y «modo concentración» en el bocadillo.");

const child = spawn(process.execPath, [path.join(ROOT, "scripts/kort.mjs"), ...extra], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...process.env }
});

child.on("exit", (code) => process.exit(code ?? 0));