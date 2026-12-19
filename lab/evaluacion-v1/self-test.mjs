#!/usr/bin/env node
// Runs the Kort Lab v1 harness tests without shell globs, so the same command
// works in Windows PowerShell 5.1, CMD, pwsh and bash.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const testsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "tests");
export const LAB_TEST_FILES = readdirSync(testsDir)
  .filter(name => /^lab-v1-.+\.test\.mjs$/.test(name))
  .sort()
  .map(name => path.join(testsDir, name));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log("Kort Lab v1 · pruebas de arnés/CI con servidor mock loopback (no es una evaluación física)");
  const result = spawnSync(process.execPath, ["--test", ...LAB_TEST_FILES], { stdio: "inherit", windowsHide: true });
  process.exitCode = result.status ?? 1;
}
