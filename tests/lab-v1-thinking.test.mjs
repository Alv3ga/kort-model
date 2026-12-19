import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import {
  diagnoseEmptyAnswer,
  parseChatResponse
} from "../lab/evaluacion-v1/lib/ollama-client.mjs";
import { MOCK_MODEL, startMockOllama } from "../lab/evaluacion-v1/lib/mock-ollama.mjs";
import { DEFAULT_THINK, executeRun, GENERATION_OPTIONS } from "../lab/evaluacion-v1/lib/runner.mjs";
import { parseThink } from "../lab/evaluacion-v1/lib/cli.mjs";
import { LAB_DIR } from "../lab/evaluacion-v1/lib/suite.mjs";
import { fakeExec, mockRun, tempDir } from "./lab-v1-helpers.mjs";

const chatRequests = mock => mock.requests.filter(r => r.path === "/api/chat");

function node(args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, shell: false, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => (stdout += chunk));
    child.stderr.on("data", chunk => (stderr += chunk));
    child.on("error", reject);
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
}

const THINKING_EXHAUSTED = {
  model: "qwen3.5:4b",
  message: {
    role: "assistant",
    content: "",
    thinking: "El usuario pregunta por la entrega. Debo razonar el día y el pendiente antes de responder."
  },
  done: true,
  done_reason: "length",
  eval_count: 1024
};

test("parseChatResponse diagnostica thinking + content vacío + done_reason length", () => {
  assert.throws(
    () => parseChatResponse(THINKING_EXHAUSTED, 12),
    error => {
      assert.equal(error.kind, "thinking_exhausted_budget");
      assert.equal(error.details.diagnosis, "thinking_exhausted_budget");
      assert.equal(error.details.doneReason, "length");
      assert.equal(error.details.rawContent, "");
      assert.ok(error.details.thinkingChars > 0);
      assert.match(error.details.thinking, /razonar el día/);
      return true;
    }
  );
  assert.equal(
    diagnoseEmptyAnswer({ thinking: THINKING_EXHAUSTED.message.thinking, doneReason: "length" }).kind,
    "thinking_exhausted_budget"
  );
  assert.equal(diagnoseEmptyAnswer({ thinking: "", doneReason: "stop" }).kind, "empty_response");
  assert.equal(diagnoseEmptyAnswer({ thinking: "solo pienso", doneReason: "stop" }).diagnosis, "thinking_without_answer");
});

test("un modelo thinking por defecto deja content vacío si no se envía think:false", async t => {
  const exhausted = await mockRun(t, {
    kinds: ["individual"],
    thinkingByDefault: true,
    think: null
  });
  assert.equal(exhausted.raw.config.think, null);
  assert.equal(exhausted.raw.config.thinkSent, "omitted");
  assert.ok(chatRequests(exhausted.mock).every(r => !("think" in r.body)));
  assert.equal(exhausted.raw.summary.modelFailures, 30);
  assert.equal(exhausted.raw.summary.errors, 0);
  for (const result of exhausted.raw.results) {
    assert.equal(result.status, "error");
    assert.equal(result.error.kind, "thinking_exhausted_budget");
    assert.equal(result.error.diagnosis, "thinking_exhausted_budget");
    assert.equal(result.diagnosis, "thinking_exhausted_budget");
    assert.equal(result.doneReason, "length");
    assert.equal(result.rawContent, "");
    assert.ok(result.thinkingChars > 0);
    assert.match(result.thinking, /agota num_predict/);
    assert.ok(result.flags.includes("respuesta_truncada"));
  }

  const fixed = await mockRun(t, { kinds: ["individual"], thinkingByDefault: true });
  assert.equal(DEFAULT_THINK, false);
  assert.equal(fixed.raw.config.think, false);
  assert.equal(fixed.raw.config.thinkSent, false);
  assert.ok(chatRequests(fixed.mock).every(r => r.body.think === false));
  assert.equal(fixed.raw.summary.recorded, 30);
  assert.equal(fixed.raw.summary.modelFailures, 0);
  assert.ok(fixed.raw.results.every(r => r.status === "pending_review" && r.answer));
});

test("la respuesta exacta de Ollama thinking se clasifica en el ejecutor", async t => {
  const { raw } = await mockRun(t, {
    kinds: ["individual"],
    behavior: ({ messages }) =>
      messages.at(-1).content.startsWith("Ingresos")
        ? { type: "thinking_exhausted", thinking: THINKING_EXHAUSTED.message.thinking }
        : { type: "ok" }
  });
  const row = raw.results.find(r => r.id === "razonamiento-1");
  assert.equal(row.error.kind, "thinking_exhausted_budget");
  assert.equal(row.doneReason, "length");
  assert.equal(row.rawContent, "");
  assert.equal(row.thinking, THINKING_EXHAUSTED.message.thinking);
  assert.equal(row.thinkingChars, THINKING_EXHAUSTED.message.thinking.length);
  assert.equal(raw.results.filter(r => r.status === "pending_review").length, 29);
});

test("CLI envía think:false por defecto y --think on lo activa", async t => {
  const cwd = await tempDir(t);
  const runsDir = path.join(cwd, "runs");
  const script = path.join(LAB_DIR, "run-all.mjs");

  const byDefault = await node([script, "qwen3.5:4b", "--mock", "--runs-dir", runsDir], { cwd });
  assert.equal(byDefault.code, 0, byDefault.stderr);
  const first = (await readdir(runsDir)).find(name => name !== "ledger.jsonl");
  const rawDefault = JSON.parse(await readFile(path.join(runsDir, first, "raw.json"), "utf8"));
  assert.equal(rawDefault.config.think, false);
  assert.equal(rawDefault.config.thinkSent, false);
  assert.equal(rawDefault.summary.recorded, 36);

  const thinkOn = await node([script, "qwen3.5:4b", "--mock", "--think", "on", "--runs-dir", runsDir], { cwd });
  assert.equal(thinkOn.code, 0, thinkOn.stderr);
  const second = (await readdir(runsDir)).filter(name => name !== "ledger.jsonl").find(name => name !== first);
  const rawOn = JSON.parse(await readFile(path.join(runsDir, second, "raw.json"), "utf8"));
  assert.equal(rawOn.config.think, true);
  assert.equal(rawOn.config.thinkSent, true);

  assert.equal(parseThink(undefined), false);
  assert.equal(parseThink("off"), false);
  assert.equal(parseThink("false"), false);
  assert.equal(parseThink("on"), true);
  assert.equal(parseThink("true"), true);
  assert.equal(parseThink("default"), null);
});

test("num_predict y timeout configurables no producen empty_response falsos", async t => {
  const mock = await startMockOllama({
    thinkingByDefault: true,
    behavior: () => ({ type: "delay", ms: 250 })
  });
  t.after(() => mock.close());
  const runsDir = await tempDir(t);

  const ok = await executeRun({
    model: MOCK_MODEL,
    kinds: ["dialogue"],
    endpoint: mock.url,
    timeoutMs: 2000,
    numPredict: 256,
    numCtx: 2048,
    runsDir,
    exec: fakeExec
  });
  assert.equal(ok.raw.config.timeoutMs, 2000);
  assert.equal(ok.raw.config.options.num_predict, 256);
  assert.equal(ok.raw.config.options.num_ctx, 2048);
  assert.equal(ok.raw.config.think, false);
  assert.ok(chatRequests(mock).every(r => r.body.think === false && r.body.options.num_predict === 256));
  assert.equal(ok.raw.summary.recorded, 6);
  assert.equal(ok.raw.summary.modelFailures, 0);
  assert.ok(ok.raw.results.every(r => r.status === "pending_review"));
  assert.deepEqual(GENERATION_OPTIONS.num_predict, 1024);

  const timed = await executeRun({
    model: MOCK_MODEL,
    kinds: ["dialogue"],
    endpoint: mock.url,
    timeoutMs: 50,
    runsDir,
    exec: fakeExec
  });
  assert.equal(timed.raw.summary.errors, 6);
  assert.ok(timed.raw.results.every(r => r.error.kind === "timeout"));
  assert.ok(timed.raw.results.every(r => r.error.kind !== "empty_response" && r.error.kind !== "thinking_exhausted_budget"));
});
