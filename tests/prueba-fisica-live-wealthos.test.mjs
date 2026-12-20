import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { probeLiveWealthOs } from "../scripts/prueba-fisica-windows-3casos.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("probeLiveWealthOs falla cerrado si 127.0.0.1:4319 no responde", async () => {
  await assert.rejects(() => probeLiveWealthOs(200), /fail-closed|4319/);
});

test("--require-live-wealthos no cae a stub cuando WealthOs no está vivo", async () => {
  const child = spawn(process.execPath, [
    path.join(ROOT, "scripts/prueba-fisica-windows-3casos.mjs"),
    "--mode=fixture",
    "--require-live-wealthos"
  ], { cwd: ROOT });
  let stderr = "";
  let stdout = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString("utf8");
  });
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("prueba física live no terminó"));
    }, 10_000);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve(status);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  assert.notEqual(code, 0);
  assert.match(`${stderr}\n${stdout}`, /4319|fail-closed|WEALTHOS_LIVE_REQUIRED/);
  assert.doesNotMatch(stdout, /"usedStub": true/);
});
