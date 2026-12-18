import test from "node:test";
import assert from "node:assert/strict";
import {
  FOUNDER_BENCHMARK_PROMPTS,
  MODE_BENCHMARK_PROMPTS,
  formatBenchmarkMarkdown,
  mockModelInference,
  parseBenchmarkArgv,
  runBenchmark
} from "../scripts/benchmark-ollama-acer.mjs";

test("parseBenchmarkArgv mock no requiere red", () => {
  const cfg = parseBenchmarkArgv(["node", "script", "--mock", "--models", "qwen2.5:7b"]);
  assert.equal(cfg.mock, true);
  assert.deepEqual(cfg.models, ["qwen2.5:7b"]);
  assert.equal(cfg.endpoint, "http://127.0.0.1:11434");
});

test("benchmark --mock cumple JSON estructurado y precisión Founder/modos", async () => {
  const { report } = await runBenchmark({
    mock: true,
    models: ["qwen2.5:7b"],
    argv: ["node", "x", "--mock", "--no-write"]
  });
  assert.equal(report.mode, "mock");
  assert.equal(report.modelResults.length, 1);
  const row = report.modelResults[0];
  assert.equal(row.summary.structuredOk, true);
  assert.equal(row.summary.accuracyOk, true);
  assert.equal(row.cases.length, FOUNDER_BENCHMARK_PROMPTS.length + MODE_BENCHMARK_PROMPTS.length);
  for (const c of row.cases) {
    assert.equal(c.structuredJsonOk, true);
    assert.equal(c.accuracy.ok, true);
    if (c.caseKind === "founder") {
      const parsed = JSON.parse(c.content);
      assert.equal(parsed.requiresHumanAuthorization, true);
    }
  }
});

test("mockModelInference es determinista", () => {
  const a = mockModelInference({ caseKind: "founder", caseId: "projects", model: "m1" });
  const b = mockModelInference({ caseKind: "founder", caseId: "projects", model: "m1" });
  assert.equal(a.content, b.content);
  assert.equal(a.ttftMs, b.ttftMs);
});

test("formatBenchmarkMarkdown incluye presupuesto 8 GB", () => {
  const md = formatBenchmarkMarkdown({
    mode: "mock",
    models: ["qwen2.5:7b"],
    vramBudget: { recommendedModels: ["qwen2.5:7b"], notes: ["nota"] },
    modelResults: [
      {
        model: "qwen2.5:7b",
        summary: { structuredOk: true, accuracyOk: true, avgTtftMs: 1, avgTokensPerSecond: 2 }
      }
    ]
  });
  assert.match(md, /8 GB/);
  assert.match(md, /qwen2\.5:7b/);
});