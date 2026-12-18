#!/usr/bin/env node
/**
 * Pipeline reproducible de empaquetado Windows (portable + NSIS).
 * En Linux/macOS genera binarios win x64 sin firma de código (esperado en CI).
 * Firma Authenticode: ejecutar en máquina Windows con certificado; ver docs/verificacion/kort-v1-1-experiencia-escritorio.md
 */
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveElectronBuilderInvocation,
  resolvePackageManagerInvocation,
} from "../lib/win32-npm-invocation.mjs";

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(DESKTOP, "../..");

function run(cmd, args, cwd, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit", shell: false, env });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} → exit ${code}`));
    });
  });
}

async function main() {
  await run(nodeBin(), [path.join(DESKTOP, "scripts/sync-kort-identity-renderer.mjs")], ROOT);
  await run(nodeBin(), [path.join(DESKTOP, "scripts/stage-kort-runtime.mjs")], ROOT);
  const npmInvoke = resolvePackageManagerInvocation("npm", ["install"]);
  await run(npmInvoke.command, npmInvoke.args, DESKTOP);
  const builderEnv = {
    ...process.env,
    CSC_IDENTITY_AUTO_DISCOVERY: "false",
  };
  const builderCliArgs = ["--config", "electron-builder.yml", "--win", "--x64"];
  if (process.env.KORT_SKIP_NSIS === "1") {
    builderCliArgs.push("--publish=never", "-c.win.target=portable");
  }
  const builder = resolveElectronBuilderInvocation(builderCliArgs);
  await run(builder.command, builder.args, builder.cwd, builderEnv);
  const distDir = path.join(ROOT, "dist/desktop-windows");
  try {
    await access(distDir);
    console.log(`\nArtefactos Windows: ${distDir}`);
  } catch {
    console.log("\nBuild terminado; revise dist/desktop-windows");
  }
}

function nodeBin() {
  return process.execPath;
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});