#!/usr/bin/env node
/**
 * Copia el núcleo Kort necesario para el paquete Windows (sin .git, runs ni secretos).
 */
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT = path.join(ROOT, "dist/kort-runtime");

const COPY_ITEMS = ["src", "scripts", "data", "apps/desktop-windows/lib"];

async function main() {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  for (const rel of COPY_ITEMS) {
    const src = path.join(ROOT, rel);
    const dest = path.join(OUT, rel);
    await mkdir(path.dirname(dest), { recursive: true });
    await cp(src, dest, { recursive: true, filter: (name) => !name.includes("node_modules") });
  }
  console.log(`Runtime staged: ${OUT} (${COPY_ITEMS.length} roots)`);
  console.log("Nota: el lanzador unificado empaquetado delega en electron-builder extraResources.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});