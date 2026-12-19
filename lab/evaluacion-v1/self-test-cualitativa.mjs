#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const testFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "tests", "lab-cualitativa.test.mjs");

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log("Kort Lab cualitativa · pruebas de arnés/CI (no es una evaluación física)");
  const result = spawnSync(process.execPath, ["--test", testFile], { stdio: "inherit", windowsHide: true });
  process.exitCode = result.status ?? 1;
}
