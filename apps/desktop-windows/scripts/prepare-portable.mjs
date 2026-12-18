#!/usr/bin/env node
/**
 * Prepara empaquetado Windows: runtime + manifiesto + (opcional) electron-builder real.
 * Un JSON manifiesto solo NO es el entregable; use `node apps/desktop-windows/scripts/build-windows.mjs`.
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DESKTOP = path.join(ROOT, "apps/desktop-windows");
const outDir = path.join(ROOT, "dist");

const manifest = {
  name: "kort-desktop-windows-v1.1",
  generatedAt: new Date().toISOString(),
  note: "Para ejecutable portable/NSIS real ejecutar build-windows.mjs (electron-builder).",
  buildPipeline: {
    stageRuntime: "node apps/desktop-windows/scripts/stage-kort-runtime.mjs",
    buildWin: "node apps/desktop-windows/scripts/build-windows.mjs",
    envSkipNsis: "KORT_SKIP_NSIS=1 (solo portable en CI Linux)",
  },
  entrypoints: {
    unified: "node scripts/start-kort-desktop-windows.mjs",
    portableExe: "dist/desktop-windows/Kort-Desktop-*-portable-x64.exe (tras build)",
    serveOnly: "node apps/desktop-windows/scripts/launch-kort-serve.mjs",
    electronOnly: "cd apps/desktop-windows && npm start",
  },
  requirements: ["Node.js 20+ (unificado sin empaquetar)", "Windows 11", "Ollama opcional 127.0.0.1:11434"],
  excludeFromArchive: [".git", "runs", "node_modules/.cache", ".kort-local"],
  signing: {
    status: "unsigned_in_ci",
    note: "Authenticode pendiente de certificado en máquina Windows del Founder",
  },
};

function stageRuntime() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(DESKTOP, "scripts/stage-kort-runtime.mjs")], {
      cwd: ROOT,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`stage exit ${code}`))));
  });
}

async function maybeBuild() {
  if (process.env.KORT_BUILD_WINDOWS !== "1") return { skipped: true };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(DESKTOP, "scripts/build-windows.mjs")], {
      cwd: ROOT,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ skipped: false, exitCode: code }));
  });
}

await import("node:fs/promises").then(({ mkdir }) => mkdir(outDir, { recursive: true }));
await stageRuntime();
const buildResult = await maybeBuild();
const outPath = path.join(outDir, "kort-desktop-portable-manifest.json");
await writeFile(outPath, `${JSON.stringify({ ...manifest, buildResult }, null, 2)}\n`, "utf8");
console.log(`Manifiesto: ${outPath}`);
console.log("Ejecutable real: node apps/desktop-windows/scripts/build-windows.mjs");