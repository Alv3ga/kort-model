#!/usr/bin/env node
/**
 * Genera manifiesto reproducible para empaquetado portable en Windows (sin secretos).
 * Ejecutar en la máquina destino tras `npm install` en apps/desktop-windows.
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const outDir = path.join(ROOT, "dist");
const manifest = {
  name: "kort-desktop-windows-v1-portable",
  generatedAt: new Date().toISOString(),
  note: "Copiar raíz del repo + node_modules de apps/desktop-windows; no incluir .kort-local ni runs/",
  entrypoints: {
    unified: "node scripts/start-kort-desktop-windows.mjs",
    serveOnly: "node apps/desktop-windows/scripts/launch-kort-serve.mjs",
    electronOnly: "cd apps/desktop-windows && npm start",
  },
  requirements: ["Node.js 20+", "Windows 11", "Ollama opcional en 127.0.0.1:11434"],
  excludeFromArchive: [".git", "runs", "node_modules/.cache", ".kort-local"],
};

await import("node:fs/promises").then(({ mkdir }) => mkdir(outDir, { recursive: true }));
const outPath = path.join(outDir, "kort-desktop-portable-manifest.json");
await writeFile(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(`Manifiesto portable: ${outPath}`);