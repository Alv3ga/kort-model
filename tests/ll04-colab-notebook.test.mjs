import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOTEBOOK = path.join(ROOT, "notebooks/LL04_MISTRAL_BAKEOFF_01_Colab_CPU.ipynb");

function loadNotebook() {
  return JSON.parse(readFileSync(NOTEBOOK, "utf8"));
}

function sourceOf(cell) {
  return Array.isArray(cell.source) ? cell.source.join("") : String(cell.source ?? "");
}

test("[LL04-COLAB] el notebook es nbformat válido, CPU-only y sin secretos ni PII", () => {
  const raw = readFileSync(NOTEBOOK, "utf8");
  const notebook = JSON.parse(raw);
  assert.equal(notebook.nbformat, 4);
  assert.equal(typeof notebook.nbformat_minor, "number");
  assert.equal(Array.isArray(notebook.cells), true);
  assert.equal(notebook.cells.length >= 7, true);

  const codeCells = notebook.cells.filter((cell) => cell.cell_type === "code");
  const markdownCells = notebook.cells.filter((cell) => cell.cell_type === "markdown");
  assert.equal(codeCells.length, 6);
  assert.equal(markdownCells.length >= 1, true);
  for (const cell of notebook.cells) {
    assert.equal(["markdown", "code"].includes(cell.cell_type), true);
    assert.equal(typeof cell.id, "string");
    assert.equal(Array.isArray(cell.source), true);
  }

  assert.equal(notebook.metadata.accelerator, "CPU");
  assert.equal(notebook.metadata.hardware.accelerator, "CPU");
  assert.equal(notebook.metadata.hardware.gpu, false);
  assert.equal(notebook.metadata.hardware.tpu, false);
  assert.equal(notebook.metadata.colab.gpuType, null);
  assert.equal(notebook.metadata.colab.name, "LL04_MISTRAL_BAKEOFF_01_Colab_CPU.ipynb");
  assert.notEqual(notebook.metadata.accelerator, "GPU");
  assert.notEqual(notebook.metadata.accelerator, "TPU");
  assert.equal(raw.includes('"accelerator": "GPU"'), false);
  assert.equal(raw.includes('"accelerator": "TPU"'), false);
  assert.equal(raw.includes('"gpuType": "T4"'), false);

  const joined = notebook.cells.map(sourceOf).join("\n");
  assert.match(joined, /feat\/ll04-mistral-bakeoff-01-cpu-preflight/);
  assert.match(joined, /Qwen3\.5:4B/);
  assert.match(joined, /Gemma 3 4B/);
  assert.match(joined, /Mistral 5 Nano/);
  assert.match(joined, /Mistral 5 Flash/);
  assert.match(joined, /ENABLE_AUTHORIZED_LOCAL_EVAL = False/);
  assert.match(joined, /E08-P2/);
  assert.match(joined, /test_final_independent\.jsonl/);
  assert.match(joined, /m04_p1_blind_test\.jsonl/);
  assert.doesNotMatch(raw, /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  assert.doesNotMatch(raw, /api[_-]?key\s*[:=]|BEGIN PRIVATE|sk-[A-Za-z0-9]{8,}|password\s*[:=]/i);
  assert.doesNotMatch(joined, /readFileSync\([^)]*test_final_independent/);
  assert.doesNotMatch(joined, /readFileSync\([^)]*m04_p1_blind_test/);
});

test("[LL04-COLAB] la lógica Python del cuaderno corre en CPU local", () => {
  const notebook = loadNotebook();
  const code = notebook.cells
    .filter((cell) => cell.cell_type === "code")
    .map(sourceOf)
    .join("\n");
  execFileSync("python3", ["-c", "import ast, sys; ast.parse(sys.stdin.read())"], {
    input: code,
    encoding: "utf8"
  });
  const output = execFileSync("python3", ["-c", code], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
    env: { ...process.env, COLAB_GPU: "", COLAB_TPU_ADDR: "" }
  });
  assert.match(output, /CPU-only OK/);
  assert.match(output, /Repositorio local detectado/);
  assert.match(output, /SHA-256: [a-f0-9]{64}/);
  assert.match(output, /es.: 9/);
  assert.match(output, /en.: 3/);
  assert.match(output, /fr.: 5/);
  assert.match(output, /nl.: 3/);
  assert.match(output, /e08-p3-qwen3\.5-4b-intermediate-schema \| N\/A/);
  assert.match(output, /gemma3:4b-reference \| N\/A/);
  assert.match(output, /mistral-5-nano \| N\/A/);
  assert.match(output, /mistral-5-flash \| N\/A/);
  assert.match(output, /NO se ejecutó inferencia real GPU\/API/);
  assert.match(output, /download skipped outside Colab|Descarga omitida fuera de Colab/);
  assert.match(output, /DESACTIVADO \/ DISABLED/);
  assert.doesNotMatch(output, /LIVE_EVAL_NOT_PART_OF_THIS_NOTEBOOK/);

  const reportPath = path.join(ROOT, "runs/ll04-mistral-bakeoff-01-colab/LL04_MISTRAL_BAKEOFF_01_colab_cpu_report.json");
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  assert.equal(report.inference_executed, false);
  assert.equal(report.gpu_used, false);
  assert.equal(report.paid_api_invoked, false);
  assert.equal(report.attempt4.training, "NO-GO");
  assert.equal(report.adapters.length, 4);
});
