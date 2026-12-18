#!/usr/bin/env node
/** Copia src/kort-identity al renderer (CSP self-only; sin ../../../src en runtime empaquetado). */
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(DESKTOP, "../..");
const SRC = path.join(ROOT, "src/kort-identity");
const DEST = path.join(DESKTOP, "renderer/kort-identity");

async function main() {
  await rm(DEST, { recursive: true, force: true });
  await mkdir(DEST, { recursive: true });
  await cp(SRC, DEST, { recursive: true });
  console.log(`kort-identity → renderer: ${path.relative(ROOT, DEST)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});