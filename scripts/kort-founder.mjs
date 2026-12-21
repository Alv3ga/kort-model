#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { ensureCredential } from "../src/durable-file.mjs";
import { startFounderDirectorServer } from "../src/founder-director.mjs";

async function main() {
  const home = path.join(os.homedir(), ".kort-founder-director");
  await mkdir(home, { recursive: true, mode: 0o700 });
  const credential = await ensureCredential(home);
  await startFounderDirectorServer({ credential });
  console.log("Kort Director local · http://127.0.0.1:8795 · credencial separada no mostrada.");
}
main().catch(() => { console.error("No se pudo iniciar Kort Director local."); process.exitCode = 1; });
