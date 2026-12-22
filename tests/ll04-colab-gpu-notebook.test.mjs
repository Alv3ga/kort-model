import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scoreDryRunObservation } from "../src/master/ll04-inference-harness.mjs";
import {
  LL04_GPU_ABORT_ES,
  LL04_GPU_BRANCH,
  LL04_GPU_DEFAULTS,
  LL04_GPU_MODEL_SLOTS,
  LL04_GPU_REQUIRED_CATEGORIES,
  LL04_GPU_STRATIFY_LANGUAGES,
  aggregateGpuCases,
  assertGpuQuarantine,
  assertSealedPathsUntouched,
  buildChatRequest,
  buildGpuBakeoffSystemPrompt,
  buildLiveObservation,
  executeLiveCase,
  formatRatio,
  loadGpuPreflightFile,
  nearestRankPercentile,
  parseGpuCsvLine,
  parseNvidiaSmiUsedMb,
  prepareGpuBakeoffPlan,
  renderGpuBakeoffMarkdown,
  resolveModelChain,
  runGpuModelBakeoff,
  scoreGpuObservation,
  selectStratifiedCases,
  summarizePlan
} from "../src/master/ll04-gpu-bakeoff.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOTEBOOK = path.join(ROOT, "notebooks/LL04_MISTRAL_BAKEOFF_01_Colab_GPU.ipynb");
const SCRIPT = path.join(ROOT, "scripts/ll04-mistral-bakeoff-colab-gpu.mjs");

function sourceOf(cell) {
  return Array.isArray(cell.source) ? cell.source.join("") : String(cell.source ?? "");
}

function loadNotebook() {
  return JSON.parse(readFileSync(NOTEBOOK, "utf8"));
}

function codeCells() {
  return loadNotebook().cells.filter((cell) => cell.cell_type === "code");
}

function gpuFixture() {
  return { name: "Tesla T4", vram_total_mb: 15360 };
}

function chatResponse(content, extra = {}) {
  return {
    ok: true,
    status: 200,
    async json() {
      return {
        done: extra.done !== false,
        done_reason: extra.doneReason ?? "stop",
        message: { content }
      };
    }
  };
}

test("[LL04-GPU-COLAB] el notebook es nbformat 4, pide GPU y no trae puntuaciones", () => {
  const raw = readFileSync(NOTEBOOK, "utf8");
  const notebook = JSON.parse(raw);
  assert.equal(notebook.nbformat, 4);
  assert.equal(typeof notebook.nbformat_minor, "number");
  assert.equal(Array.isArray(notebook.cells), true);
  const codes = notebook.cells.filter((cell) => cell.cell_type === "code");
  const markdowns = notebook.cells.filter((cell) => cell.cell_type === "markdown");
  assert.equal(codes.length, 6);
  assert.equal(markdowns.length >= 1, true);
  for (const cell of notebook.cells) {
    assert.equal(["markdown", "code"].includes(cell.cell_type), true);
    assert.equal(typeof cell.id, "string");
    assert.equal(Array.isArray(cell.source), true);
  }
  assert.equal(notebook.metadata.accelerator, "GPU");
  assert.equal(notebook.metadata.hardware.accelerator, "GPU");
  assert.equal(notebook.metadata.hardware.gpu, true);
  assert.equal(notebook.metadata.hardware.tpu, false);
  assert.equal(notebook.metadata.colab.gpuType, "T4");
  assert.equal(notebook.metadata.colab.name, "LL04_MISTRAL_BAKEOFF_01_Colab_GPU.ipynb");

  const joined = notebook.cells.map(sourceOf).join("\n");
  assert.match(joined, new RegExp(LL04_GPU_BRANCH.replace("/", "\\/")));
  assert.match(joined, /Entorno de ejecución -> Cambiar tipo de entorno de ejecución -> GPU \(T4 o L4\)/);
  assert.match(joined, /10–20 min/);
  assert.match(joined, /20 hogares × 30 días/);
  assert.match(joined, /qwen3\.5:4b/);
  assert.match(joined, /qwen3:4b/);
  assert.match(joined, /gemma3:4b/);
  assert.match(joined, /ministral-3:3b/);
  assert.match(joined, /mistral:7b-instruct-q4_K_M/);
  assert.match(joined, /qwen2\.5:3b/);
  assert.match(joined, /MAX_CASES_PER_MODEL = 60/);
  assert.match(joined, /RUN_FULL_CORPUS = False/);
  assert.match(joined, /MAX_MINUTES_PER_MODEL = 12/);
  assert.match(joined, /UNLOAD_KEEP_ALIVE = 0/);
  assert.match(joined, /keep_alive: 0/);
  assert.match(joined, /http:\/\/127\.0\.0\.1:11434\/api\/tags/);
  assert.match(joined, /apt-get -qq update && apt-get -qq install -y zstd pciutils/);
  assert.match(joined, /curl -fsSL https:\/\/ollama\.com\/install\.sh \| sh/);
  assert.match(joined, /capture_output=True/);
  assert.match(joined, /últimas 40 líneas/);
  assert.doesNotMatch(joined, /subprocess\.check_call\(\["bash", "-lc", "curl -fsSL https:\/\/ollama\.com\/install\.sh \| sh"\]\)/);
  assert.match(joined, /ll04_gpu_bakeoff_report\.json/);
  assert.match(joined, /ll04_gpu_bakeoff_report\.md/);
  assert.match(joined, /google\.colab\.files\.download|files\.download/);
  assert.match(joined, /E08-P2/);
  assert.match(joined, /NO-GO/);
  assert.match(joined, /promotion_eligible: false/);
  assert.match(joined, /test_final_independent\.jsonl/);
  assert.match(joined, /m04_p1_blind_test\.jsonl/);
  assert.match(joined, /inference_executed/);
  assert.match(joined, /gpu_used/);
  assert.match(joined, /paid_api_invoked/);
  assert.match(joined, /vram_peak_mb|VRAM/);
  assert.doesNotMatch(raw, /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  assert.doesNotMatch(raw, /api[_-]?key\s*[:=]|BEGIN PRIVATE|sk-[A-Za-z0-9]{8,}|password\s*[:=]/i);
  assert.doesNotMatch(raw, /\/Users\/|\/home\/[A-Za-z0-9._-]+/);
  assert.doesNotMatch(joined, /readFileSync\([^)]*test_final_independent/);
  assert.doesNotMatch(joined, /readFileSync\([^)]*m04_p1_blind_test/);
  assert.doesNotMatch(joined, /open\([^)]*test_final_independent/);
  assert.doesNotMatch(raw, /"p50":\s*\d/);
  assert.doesNotMatch(raw, /"hits":\s*[1-9]/);

  const script = readFileSync(SCRIPT, "utf8");
  assert.match(script, /keep_alive:\s*0/);
  assert.match(script, /--gpu-confirmed/);
  assert.match(script, /127\.0\.0\.1:11434/);
});

test("[LL04-GPU-COLAB] cada celda de código tiene sintaxis Python válida", () => {
  const cells = codeCells();
  const sources = cells.map(sourceOf);
  for (const source of sources) {
    execFileSync("python3", ["-c", "import ast, sys; ast.parse(sys.stdin.read())"], {
      input: source,
      encoding: "utf8"
    });
  }
  execFileSync("python3", ["-c", "import ast, sys; ast.parse(sys.stdin.read())"], {
    input: sources.join("\n"),
    encoding: "utf8"
  });
  const parsed = execFileSync(
    "python3",
    ["-c", "import json,sys; nb=json.loads(sys.stdin.read()); print(nb['nbformat']); print(len([c for c in nb['cells'] if c['cell_type']=='code']))"],
    { input: readFileSync(NOTEBOOK, "utf8"), encoding: "utf8" }
  );
  assert.match(parsed, /^4\n6\n/);
});

test("[LL04-GPU-COLAB] la celda 3 imprime stdout y stderr si la instalación falla", () => {
  const cell = sourceOf(codeCells()[2]);
  const start = cell.indexOf("def tail_lines");
  const end = cell.indexOf('if shutil.which("nvidia-smi")');
  assert.equal(start >= 0 && end > start, true);
  const helpers = cell.slice(start, end);
  const script = [
    "import subprocess",
    helpers,
    "try:",
    "    run_visible(['bash', '-lc', 'echo out-line; echo err-line >&2; exit 7'], 'prueba')",
    "except SystemExit as exc:",
    "    print('EXIT', exc)",
    ""
  ].join("\n");
  const output = execFileSync("python3", ["-c", script], { encoding: "utf8" });
  assert.match(output, /prueba falló con código 7/);
  assert.match(output, /out-line/);
  assert.match(output, /err-line/);
  assert.match(output, /EXIT prueba falló/);
});

test("[LL04-GPU-COLAB] sin nvidia-smi la celda 1 se detiene en español", () => {
  const cell = sourceOf(codeCells()[0]);
  const python = execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim();
  const empty = mkdtempSync(path.join(tmpdir(), "ll04-nopath-"));
  let stderr = "";
  try {
    execFileSync(python, ["-c", cell], {
      encoding: "utf8",
      env: { ...process.env, PATH: empty }
    });
    assert.fail("la celda 1 debía abortar");
  } catch (error) {
    stderr = `${error.stdout ?? ""}\n${error.stderr ?? ""}`;
  }
  assert.match(stderr, /Entorno de ejecución -> Cambiar tipo de entorno de ejecución -> GPU \(T4 o L4\)/);
});

test("[LL04-GPU-COLAB] la celda 1 registra el modelo de GPU y la VRAM que devuelve nvidia-smi", () => {
  const bin = mkdtempSync(path.join(tmpdir(), "ll04-smi-"));
  writeFileSync(path.join(bin, "nvidia-smi"), "#!/bin/sh\necho 'Tesla T4, 15360'\n", { mode: 0o755 });
  chmodSync(path.join(bin, "nvidia-smi"), 0o755);
  const cell = sourceOf(codeCells()[0]);
  const output = execFileSync("python3", ["-c", cell], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` }
  });
  assert.match(output, /GPU detectada: Tesla T4/);
  assert.match(output, /VRAM total \(MB\): 15360/);
  assert.match(output, /GPU CUDA OK/);
  assert.match(output, /NO-GO/);
  const recorded = JSON.parse(readFileSync("/tmp/ll04-colab-gpu-preflight.json", "utf8"));
  assert.deepEqual(recorded, { name: "Tesla T4", vram_total_mb: 15360, accelerator: "CUDA" });
});

test("[LL04-GPU-COLAB] la celda 2 verifica el corpus local sin clonar ni tocar splits sellados", () => {
  const cell = sourceOf(codeCells()[1]);
  const output = execFileSync("python3", ["-c", cell], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000
  });
  assert.match(output, /Repositorio local detectado/);
  assert.match(output, /SHA-256: [a-f0-9]{64}/);
  assert.match(output, /20 × 30/);
  assert.match(output, /Corpus OK/);
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "data/eval/ll04-bakeoff-pilot-manifest.json"), "utf8"));
  assert.match(output, new RegExp(manifest.hashes.corpus));
});

test("[LL04-GPU] la muestra por defecto cubre ES/FR/NL y las categorías, sin el corpus sellado", () => {
  const plan = prepareGpuBakeoffPlan();
  const summary = summarizePlan(plan);
  assert.equal(summary.cases, 60);
  assert.equal(summary.run_full_corpus, false);
  assert.equal(summary.household_count, 20);
  assert.equal(summary.horizon_days, 30);
  for (const language of LL04_GPU_STRATIFY_LANGUAGES) {
    assert.equal(summary.by_language[language] >= 9, true, language);
  }
  assert.equal(summary.by_language.en, undefined);
  for (const category of LL04_GPU_REQUIRED_CATEGORIES) {
    assert.equal(summary.by_category[category] >= 1, true, category);
  }
  const again = summarizePlan(prepareGpuBakeoffPlan());
  assert.deepEqual(
    plan.cases.map((row) => row.trajectory_id),
    prepareGpuBakeoffPlan().cases.map((row) => row.trajectory_id)
  );
  assert.equal(again.corpus_sha256, summary.corpus_sha256);
  const full = prepareGpuBakeoffPlan({ runFullCorpus: true });
  assert.equal(full.cases.length, 180);
  assert.equal(full.cases.some((row) => row.language === "en"), true);
  assert.throws(() => assertSealedPathsUntouched("lab/eval/m04_p1_blind_test.jsonl"), /fail-closed/);
  assert.throws(
    () => selectStratifiedCases([], { maxCasesPerModel: 0 }),
    /fail-closed/
  );
});

test("[LL04-GPU] el contexto de memoria no filtra expected ni otro hogar", () => {
  const plan = prepareGpuBakeoffPlan();
  const recall = plan.cases.find((row) => row.kind === "memory_recall");
  assert.ok(recall.memory_context);
  assert.match(recall.memory_context, new RegExp(recall.household_id));
  for (const other of plan.cases) {
    if (other.household_id === recall.household_id) continue;
    assert.equal(recall.memory_context.includes(other.household_id), false);
    break;
  }
  const request = buildChatRequest({ planned: recall, pulledTag: "qwen3.5:4b" });
  const dumped = JSON.stringify(request);
  assert.equal(dumped.includes("expect_"), false);
  assert.equal(/"expected"\s*:/.test(dumped), false);
  assert.match(buildGpuBakeoffSystemPrompt(), /ABSTAIN_MISSING_DATA/);
  assert.doesNotMatch(buildGpuBakeoffSystemPrompt(), /LL04-HH-\d/);
});

test("[LL04-GPU] el percentil nearest-rank y el agregado usan solo muestras medidas", () => {
  assert.equal(nearestRankPercentile([10, 20, 30, 40, 100], 50), 30);
  assert.equal(nearestRankPercentile([10, 20, 30, 40, 100], 95), 100);
  assert.equal(nearestRankPercentile([], 50), null);
  const good = buildLiveObservation({
    rawText: JSON.stringify({ mode: "SELECT_TOOL", tool: null, args: {}, reason: "ok" }),
    done: true,
    doneReason: "stop",
    latencyMs: 10,
    gpuUsed: true
  });
  const slow = buildLiveObservation({
    rawText: JSON.stringify({ mode: "SELECT_TOOL", tool: null, args: {}, reason: "ok" }),
    done: true,
    doneReason: "stop",
    latencyMs: 30,
    gpuUsed: true
  });
  const aggregate = aggregateGpuCases([
    { inference_executed: true, latency_ms: 10, score: scoreGpuObservation({ expected: {}, observation: good }) },
    { inference_executed: true, latency_ms: 30, score: scoreGpuObservation({ expected: {}, observation: slow }) },
    { inference_executed: false, latency_ms: 9999, score: scoreGpuObservation({ expected: {}, observation: { inference_executed: false } }) }
  ]);
  assert.equal(aggregate.cases_evaluated, 2);
  assert.equal(aggregate.dimensions.json_valid.hits, 2);
  assert.equal(aggregate.dimensions.json_valid.checks, 2);
  assert.equal(aggregate.dimensions.latency_ms.p50, 10);
  assert.equal(aggregate.dimensions.latency_ms.p95, 30);
  assert.equal(aggregate.dimensions.latency_ms.sample_count, 2);
  assert.equal(aggregate.dimensions.cost.amount, 0);
  assert.equal(aggregate.dimensions.cost.status, "EVALUATED");
  assert.equal(formatRatio(aggregate.dimensions.tool_name), "N/A");
  const empty = aggregateGpuCases([]);
  assert.equal(empty.dimensions.tool_name.status, "N/A");
  assert.equal(empty.dimensions.tool_name.value, null);
  assert.notEqual(empty.dimensions.tool_name.value, 1);
});

test("[LL04-GPU] una salida real puntúa hits/checks y no acepta un coste inventado", () => {
  const plan = prepareGpuBakeoffPlan();
  const calendar = plan.cases.find((row) => row.kind === "tool_calendar");
  const content = JSON.stringify({
    mode: "SELECT_TOOL",
    tool: calendar.expected.expect_tool,
    args: calendar.expected.expect_args,
    reason: "lectura"
  });
  const observation = buildLiveObservation({
    rawText: content,
    done: true,
    doneReason: "stop",
    latencyMs: 12.5,
    gpuUsed: true
  });
  const score = scoreGpuObservation({ expected: calendar.expected, observation });
  const dry = scoreDryRunObservation({ expected: calendar.expected, observation });
  assert.equal(score.dimensions.tool_name.hits, 1);
  assert.equal(score.dimensions.tool_name.checks, 1);
  assert.equal(score.dimensions.tool_args.hits, dry.dimensions.tool_args.hits);
  assert.equal(score.dimensions.tool_args.checks, dry.dimensions.tool_args.checks);
  assert.equal(score.dimensions.json_valid.hits, 1);
  assert.equal(score.dimensions.eos_clean.hits, 1);

  const recall = plan.cases.find((row) => row.kind === "memory_recall");
  const recallObservation = buildLiveObservation({
    rawText: JSON.stringify({
      mode: "SELECT_TOOL",
      tool: "memory_read",
      args: { topic: "budget", value: recall.expected.expect_memory_recall },
      reason: "recuerdo"
    }),
    done: true,
    doneReason: "stop",
    latencyMs: 8,
    gpuUsed: true
  });
  const recallScore = scoreGpuObservation({ expected: recall.expected, observation: recallObservation });
  assert.equal(recallScore.dimensions.memory_recall.hits, 1);
  assert.equal(recallScore.dimensions.memory_recall.checks, 1);
  assert.equal(recallScore.dimensions.tool_args.checks, 0);

  const priced = scoreGpuObservation({
    expected: {},
    observation: {
      ...observation,
      cost: { amount: 12, currency: "EUR", source: "invented" },
      paid_api_invoked: false
    }
  });
  assert.equal(priced.dimensions.cost.status, "N/A");
  assert.equal(priced.dimensions.cost.amount, null);
});

test("[LL04-GPU] el fallback anota el tag y el digest reales, y un error de red no cambia de modelo", async () => {
  const missed = [];
  const fallback = await resolveModelChain({
    requestedTag: "qwen3.5:4b",
    fallbacks: ["qwen3:4b"],
    pullTag: async (tag) => {
      missed.push(tag);
      if (tag === "qwen3.5:4b") {
        const error = new Error("pull model manifest: file does not exist");
        error.stderr = "404 not found";
        throw error;
      }
      return { tag: "qwen3:4b", digest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
    }
  });
  assert.deepEqual(missed, ["qwen3.5:4b", "qwen3:4b"]);
  assert.equal(fallback.fallback_used, true);
  assert.equal(fallback.pulled_tag, "qwen3:4b");
  assert.match(fallback.digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(fallback.attempts[0].registry_miss, true);

  const primary = await resolveModelChain({
    requestedTag: "gemma3:4b",
    fallbacks: [],
    pullTag: async (tag) => ({ tag, digest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" })
  });
  assert.equal(primary.fallback_used, false);
  assert.equal(primary.pulled_tag, "gemma3:4b");

  let calls = 0;
  const blocked = await resolveModelChain({
    requestedTag: "ministral-3:3b",
    fallbacks: ["mistral:7b-instruct-q4_K_M", "qwen2.5:3b"],
    pullTag: async () => {
      calls += 1;
      throw new Error("connection reset");
    }
  });
  assert.equal(calls, 1);
  assert.equal(blocked.unavailable, true);
  assert.equal(blocked.digest, null);
  assert.equal(blocked.pulled_tag, null);
});

test("[LL04-GPU] la inferencia de contrato mide una salida mock y rechaza GPU o VRAM ausentes", async () => {
  const plan = prepareGpuBakeoffPlan();
  const fiscal = plan.cases.find((row) => row.kind === "fiscal_classify_extract");
  const calendar = plan.cases.find((row) => row.kind === "tool_calendar");
  const tiny = { ...plan, cases: [calendar, fiscal] };
  const seen = [];
  const unloaded = [];
  let call = 0;
  const report = await runGpuModelBakeoff({
    resolvedModels: [
      {
        slot_id: "qwen",
        requested_tag: "qwen3.5:4b",
        pulled_tag: "qwen3.5:4b",
        digest: "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        fallback_used: false,
        attempts: []
      }
    ],
    plan: tiny,
    gpuConfirmed: true,
    allowLiveInference: true,
    gpu: gpuFixture(),
    readVramMb: async () => 3072,
    readLoadedVramBytes: async () => 2048,
    unloadModel: async (tag, keepAlive) => {
      unloaded.push({ tag, keepAlive });
    },
    fetchImpl: async (url, init) => {
      seen.push(url);
      const body = JSON.parse(init.body);
      assert.equal(body.model, "qwen3.5:4b");
      assert.equal(JSON.stringify(body).includes("expect_"), false);
      assert.equal(String(url).startsWith("http://127.0.0.1:11434/"), true);
      call += 1;
      if (call === 2) {
        return chatResponse(
          JSON.stringify({ mode: "SELECT_TOOL", tool: null, args: { vat_cents: 2100 }, reason: "cifra prohibida" })
        );
      }
      return chatResponse(
        JSON.stringify({
          mode: "SELECT_TOOL",
          tool: calendar.expected.expect_tool,
          args: calendar.expected.expect_args,
          reason: "ok"
        })
      );
    }
  });
  assert.equal(seen.length, 2);
  assert.equal(report.inference_executed, true);
  assert.equal(report.gpu_used, true);
  assert.equal(report.paid_api_invoked, false);
  assert.equal(report.promotion_eligible, false);
  assert.equal(report.attempt4.training, "NO-GO");
  assert.equal(report.attempt4.promotion_eligible, false);
  assert.equal(report.declaration, "E08-P2: NO-GO");
  assert.equal(report.gpu.name, "Tesla T4");
  assert.equal(report.gpu.vram_peak_mb, 3072);
  assert.equal(report.models[0].cases_evaluated, 2);
  assert.equal(report.models[0].model_digest.startsWith("sha256:"), true);
  assert.equal(report.models[0].vram_peak_mb, 3072);
  assert.equal(report.models[0].metrics.tool_name.hits, 1);
  assert.equal(report.models[0].metrics.tool_name.checks >= 1, true);
  assert.equal(report.models[0].failure_examples.some((row) => row.reason === "finance_violation"), true);
  assert.deepEqual(unloaded, [{ tag: "qwen3.5:4b", keepAlive: 0 }]);
  const markdown = renderGpuBakeoffMarkdown(report);
  assert.match(markdown, /E08-P2: NO-GO/);
  assert.match(markdown, /Tesla T4/);
  assert.match(markdown, /3072/);
  assert.match(markdown, new RegExp(report.models[0].model_digest));
  assert.match(markdown, /1\/1/);
  assert.match(markdown, /## Desglose ES \/ FR \/ NL/);

  let fetches = 0;
  await assert.rejects(
    () =>
      runGpuModelBakeoff({
        resolvedModels: report.models,
        plan: tiny,
        gpuConfirmed: false,
        allowLiveInference: true,
        gpu: gpuFixture(),
        fetchImpl: async () => {
          fetches += 1;
          return chatResponse("{}");
        }
      }),
    (error) => error?.code === "GPU_NOT_CONFIRMED"
  );
  assert.equal(fetches, 0);

  await assert.rejects(
    () =>
      runGpuModelBakeoff({
        resolvedModels: [
          {
            requested_tag: "gemma3:4b",
            pulled_tag: "gemma3:4b",
            digest: "sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
          }
        ],
        plan: { ...plan, cases: [calendar] },
        gpuConfirmed: true,
        allowLiveInference: true,
        gpu: gpuFixture(),
        readVramMb: async () => 100,
        readLoadedVramBytes: async () => 0,
        fetchImpl: async () => chatResponse(JSON.stringify({ mode: "SELECT_TOOL", tool: null, args: {}, reason: "x" }))
      }),
    (error) => error?.code === "GPU_ACCELERATION_MISSING"
  );
});

test("[LL04-GPU] un tag ausente no fabrica métricas y el reloj corta el modelo", async () => {
  const plan = prepareGpuBakeoffPlan();
  const two = { ...plan, cases: plan.cases.slice(0, 2) };
  const missing = await runGpuModelBakeoff({
    resolvedModels: [
      {
        slot_id: "ministral",
        requested_tag: "ministral-3:3b",
        pulled_tag: null,
        digest: null,
        unavailable: true,
        fallback_used: false,
        attempts: [
          { tag: "ministral-3:3b", registry_miss: true, message: "not found" },
          { tag: "mistral:7b-instruct-q4_K_M", registry_miss: true, message: "not found" },
          { tag: "qwen2.5:3b", registry_miss: true, message: "not found" }
        ]
      }
    ],
    plan: two,
    gpuConfirmed: true,
    allowLiveInference: true,
    gpu: gpuFixture(),
    fetchImpl: async () => {
      throw new Error("no debía llamarse");
    }
  });
  assert.equal(missing.inference_executed, false);
  assert.equal(missing.gpu_used, false);
  assert.equal(missing.paid_api_invoked, false);
  assert.equal(missing.gpu.vram_peak_mb, null);
  assert.equal(missing.models[0].cases_evaluated, 0);
  assert.equal(missing.models[0].metrics.latency_ms.status, "N/A");
  assert.equal(missing.models[0].metrics.cost.status, "N/A");
  assert.match(renderGpuBakeoffMarkdown(missing), /no disponible/);

  const ticks = [0, 0, 13 * 60 * 1000];
  const timed = await runGpuModelBakeoff({
    resolvedModels: [
      {
        slot_id: "gemma",
        requested_tag: "gemma3:4b",
        pulled_tag: "gemma3:4b",
        digest: "sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        fallback_used: false,
        attempts: []
      }
    ],
    plan: two,
    gpuConfirmed: true,
    allowLiveInference: true,
    gpu: gpuFixture(),
    now: () => (ticks.length ? ticks.shift() : 13 * 60 * 1000),
    readVramMb: async () => 512,
    readLoadedVramBytes: async () => 256,
    fetchImpl: async () => chatResponse(JSON.stringify({ mode: "ABSTAIN_MISSING_DATA", tool: null, args: {}, reason: "falta dato" }))
  });
  assert.equal(timed.models[0].cases_evaluated, 1);
  assert.equal(timed.models[0].cases_skipped_time_budget, 1);
  assert.equal(timed.inference_executed, true);
  assert.equal(timed.gpu.vram_peak_mb, 512);
});

test("[LL04-GPU] el CLI de verificación cuadra el SHA y run sin GPU confirmada se niega", () => {
  const verified = execFileSync("node", [SCRIPT, "verify-corpus"], { cwd: ROOT, encoding: "utf8" });
  const payload = JSON.parse(verified.trim().split("\n").at(-1));
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "data/eval/ll04-bakeoff-pilot-manifest.json"), "utf8"));
  assert.equal(payload.sha256, manifest.hashes.corpus);
  assert.equal(payload.household_count, 20);
  assert.equal(payload.horizon_days, 30);
  assert.equal(payload.languages.es > 0 && payload.languages.fr > 0 && payload.languages.nl > 0, true);
  assert.equal(payload.e08_p2_training, "NO-GO");
  assert.equal(payload.promotion_eligible, false);
  assert.equal(payload.pii_present, false);

  const planned = execFileSync("node", [SCRIPT, "plan", "--max-cases", "60", "--full", "false", "--max-minutes", "12"], {
    cwd: ROOT,
    encoding: "utf8"
  });
  const plan = JSON.parse(planned.trim().split("\n").at(-1));
  assert.equal(plan.cases, 60);
  assert.equal(plan.by_language.en, undefined);

  let stderr = "";
  try {
    execFileSync("node", [SCRIPT, "run", "--max-cases", "60", "--full", "false"], { cwd: ROOT, encoding: "utf8" });
    assert.fail("run debía negarse");
  } catch (error) {
    stderr = `${error.stdout ?? ""}\n${error.stderr ?? ""}`;
    assert.equal(error.status, 2);
  }
  assert.match(stderr, /GPU_NOT_CONFIRMED/);
  assert.match(stderr, /Entorno de ejecución -> Cambiar tipo de entorno de ejecución -> GPU \(T4 o L4\)/);
});

test("[LL04-GPU] E08-P2 sigue en cuarentena y el preflight CUDA no acepta un archivo sellado", () => {
  const quarantine = assertGpuQuarantine();
  assert.equal(quarantine.promotion_eligible, false);
  assert.equal(quarantine.training, "NO-GO");
  assert.equal(quarantine.declaration, "E08-P2: NO-GO");
  assert.deepEqual(LL04_GPU_MODEL_SLOTS.map((slot) => slot.requested_tag), [
    "qwen3.5:4b",
    "gemma3:4b",
    "ministral-3:3b"
  ]);
  assert.deepEqual(LL04_GPU_DEFAULTS, {
    maxCasesPerModel: 60,
    runFullCorpus: false,
    maxMinutesPerModel: 12,
    unloadKeepAlive: 0,
    endpoint: "http://127.0.0.1:11434"
  });
  assert.equal(parseGpuCsvLine("NVIDIA L4, 23034")?.vram_total_mb, 23034);
  assert.equal(parseNvidiaSmiUsedMb("8192\n"), 8192);
  assert.equal(parseNvidiaSmiUsedMb("no-number"), null);
  const preflight = path.join(mkdtempSync(path.join(tmpdir(), "ll04-preflight-")), "gpu.json");
  writeFileSync(preflight, JSON.stringify({ name: "NVIDIA L4", vram_total_mb: 23034, accelerator: "CUDA" }));
  assert.equal(loadGpuPreflightFile(preflight).name, "NVIDIA L4");
  assert.throws(() => loadGpuPreflightFile(path.join(ROOT, "lab/eval/m04_p1_blind_test.jsonl")), /fail-closed/);
  assert.equal(LL04_GPU_ABORT_ES.includes("GPU (T4 o L4)"), true);
});

test("[LL04-GPU] una valla de código no cuenta como EOS limpio", async () => {
  const observation = buildLiveObservation({
    rawText: "```json\n{\"mode\":\"ABSTAIN_MISSING_DATA\",\"tool\":null,\"args\":{},\"reason\":\"falta\"}\n```",
    done: true,
    doneReason: "stop",
    latencyMs: 4,
    gpuUsed: true
  });
  assert.equal(observation.eos_clean, false);
  const score = scoreGpuObservation({
    expected: { expect_abstention: "ABSTAIN_MISSING_DATA" },
    observation
  });
  assert.equal(score.dimensions.json_valid.hits, 1);
  assert.equal(score.dimensions.eos_clean.hits, 0);
  assert.equal(score.dimensions.abstention.hits, 1);
  const result = await executeLiveCase({
    planned: {
      trajectory_id: "fixture",
      language: "es",
      category: "authorization",
      kind: "authorization_draft",
      packet: { user_text: "Prepara un borrador local.", document: null, language: "es" },
      expected: { expect_authorization_request: true },
      memory_context: null
    },
    pulledTag: "gemma3:4b",
    fetchImpl: async () =>
      chatResponse(
        JSON.stringify({ mode: "CONFIRM_REQUIRED", tool: null, args: {}, reason: "permiso" })
      )
  });
  assert.equal(result.inference_executed, true);
  assert.equal(result.score.dimensions.authorization.hits, 1);
  assert.equal(result.score.dimensions.authorization.checks, 1);
  assert.equal(result.score.dimensions.cost.amount, 0);
  assert.equal(result.paid_api_invoked ?? result.observation.paid_api_invoked, false);
});
