import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts/eval-provider-contract.mjs");

function runEval(extraArgs = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...extraArgs], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
}

test("eval-provider-contract determinista termina sin fallos", async () => {
  const { code, stdout, stderr } = await runEval();
  assert.equal(stderr, "");
  assert.equal(code, 0);
  const report = JSON.parse(stdout);
  assert.equal(report.fases.length, 2);
  assert.equal(report.fases[0].fase, "determinista");
  assert.equal(report.fases[0].fallos, 0);
  assert.equal(report.fases[0].casos, 7);
  assert.equal(report.fases[1].fase, "DEV");
  assert.equal(report.fases[1].fallos, 0);
});