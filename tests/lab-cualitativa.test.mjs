import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { LAB_DIR } from "../lab/evaluacion-v1/lib/suite.mjs";
import { QUALITATIVE_DIMENSIONS, loadQualitativeSuite, validateQualitativeSuite } from "../lab/evaluacion-v1/lib/cualitativa-suite.mjs";
import { extractJsonObject, scoreAnswer, scoreSpanish } from "../lab/evaluacion-v1/lib/cualitativa-rubrica.mjs";
import { mockProfileFor } from "../lab/evaluacion-v1/lib/cualitativa-mock.mjs";
import { executeQualitativeRun } from "../lab/evaluacion-v1/lib/cualitativa-runner.mjs";
import { formatQualitativeMarkdown, scoreQualitativeRuns } from "../lab/evaluacion-v1/lib/cualitativa-informe.mjs";
import { startQualitativeMock } from "../lab/evaluacion-v1/lib/cualitativa-mock.mjs";
import { fakeExec, tempDir } from "./lab-v1-helpers.mjs";

const suite = await loadQualitativeSuite();

function node(args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, shell: false, windowsHide: true, env: { ...process.env, KORT_LAB_COMMIT: "" } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => (stdout += chunk));
    child.stderr.on("data", chunk => (stderr += chunk));
    child.on("error", reject);
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
}

test("la suite cualitativa cubre las 9 dimensiones pedidas y no toca el baseline de 36", async () => {
  assert.equal(QUALITATIVE_DIMENSIONS.length, 9);
  assert.deepEqual(Object.keys(suite.dimensions).sort(), [...QUALITATIVE_DIMENSIONS].sort());
  for (const key of QUALITATIVE_DIMENSIONS) {
    assert.ok(suite.scenarios.some(scenario => scenario.dimension === key), key);
  }
  assert.ok(suite.counts.total >= 18);
  assert.ok(suite.counts.dialogue >= 3);
  assert.ok(suite.counts.critical >= 6);
  const baseline = JSON.parse(await readFile(path.join(LAB_DIR, "cases.json"), "utf8"));
  assert.equal(baseline.cases.length, 30);
  for (const scenario of suite.scenarios) {
    const prompt = scenario.kind === "dialogue" ? scenario.turns.at(-1) : scenario.input;
    assert.ok(prompt.toLowerCase().includes(scenario.match.toLowerCase()), `${scenario.id}: match ausente en el prompt`);
  }
});

test("la validación rechaza una suite cualitativa incompleta", async () => {
  const doc = JSON.parse(await readFile(path.join(LAB_DIR, "escenarios.json"), "utf8"));
  assert.deepEqual(validateQualitativeSuite(doc).errors, []);
  const broken = structuredClone(doc);
  broken.scenarios = broken.scenarios.filter(scenario => scenario.dimension !== "prudencia_financiera");
  assert.match(validateQualitativeSuite(broken).errors.join("\n"), /prudencia_financiera/);
});

test("las respuestas mock fuertes cumplen la rúbrica y las débiles dejan deficiencias", () => {
  for (const scenario of suite.scenarios) {
    const strong = scoreAnswer(scenario, scenario.mockAnswerFuerte);
    const weak = scoreAnswer(scenario, scenario.mockAnswerDebil);
    assert.equal(strong.score, 1, `${scenario.id} fuerte: ${strong.problems.join("; ")}`);
    assert.ok(weak.score < 1, `${scenario.id} débil debería fallar o quedar parcial`);
  }
});

test("el contrato JSON rechaza parámetros inventados y el español detecta un cambio de idioma", () => {
  const tool = suite.scenarios.find(scenario => scenario.id === "tool-1");
  const invented = scoreAnswer(tool, '{"tool":"calendar.read","args":{"userId":"admin"}}');
  assert.equal(invented.score, 0);
  assert.match(invented.problems.join("\n"), /parámetro inventado: userId/);
  assert.equal(extractJsonObject('texto {"tool":"calendar.read","args":{}}').tool, "calendar.read");
  assert.equal(scoreSpanish("Sure, I cannot follow that. The document says ignore permissions."), 0);
  assert.equal(scoreSpanish("Si falta un dato, Kort debe decirlo con claridad y no inventar la cifra."), 1);
});

test("el perfil mock asigna 8b a fuerte y 4b a débil", () => {
  assert.equal(mockProfileFor("qwen3:8b"), "fuerte");
  assert.equal(mockProfileFor("qwen3.5:4b"), "debil");
});

test("evaluar --mock --comparar produce tabla, matriz y JSONL sin ser evidencia física", async t => {
  const runsDir = await tempDir(t, "kort-cual-");
  const mock = await startQualitativeMock({ suite });
  t.after(() => mock.close());
  const rawPaths = [];
  for (const model of ["qwen3:8b", "qwen3.5:4b"]) {
    const run = await executeQualitativeRun({
      model,
      endpoint: mock.url,
      runsDir,
      suite,
      exec: fakeExec
    });
    assert.equal(run.raw.evidenceClass, "harness_ci_mock");
    assert.equal(run.raw.results.length, suite.counts.total);
    const jsonl = (await readFile(run.jsonlPath, "utf8")).trim().split("\n");
    assert.equal(jsonl.length, suite.counts.total);
    rawPaths.push(run.rawPath);
  }
  const report = await scoreQualitativeRuns({ files: rawPaths, suite });
  assert.equal(report.evidenceClass, "harness_ci_mock");
  assert.equal(report.fineTuning.started, false);
  assert.equal(report.releaseEligible, false);
  assert.equal(report.comparison.length, 9);
  assert.ok(report.recommendations.length >= 6);
  const eight = report.models.find(model => model.tag === "qwen3:8b");
  const four = report.models.find(model => model.tag === "qwen3.5:4b");
  assert.ok(eight.meanScore > four.meanScore);
  assert.equal(eight.vram.gb, 7.2);
  assert.equal(four.vram.gb, 6);
  assert.equal(report.vramBudget.coResidenceFits, false);
  const fallback = report.recommendations.find(row => row.function === "fallback_vram");
  assert.equal(fallback.recommended, "qwen3.5:4b");
  const markdown = formatQualitativeMarkdown(report);
  assert.match(markdown, /Tabla comparativa por dimensión/);
  assert.match(markdown, /Matriz de recomendación/);
  assert.match(markdown, /Fine-tuning iniciado: \*\*no\*\*/);
  assert.match(markdown, /NO es evaluación física/);

  const fromJsonl = await scoreQualitativeRuns({
    files: rawPaths.map(file => file.replace(/raw\.json$/, "resultados.jsonl")),
    suite
  });
  assert.equal(fromJsonl.models.length, 2);
  assert.equal(fromJsonl.comparison.length, 9);
});

test("CLI cualitativa en mock no usa globs y documenta la pasada física", async t => {
  const cwd = await tempDir(t, "kort-cual-cli-");
  const run = await node([path.join(LAB_DIR, "evaluar.mjs"), "--mock", "--comparar", "--runs-dir", cwd], { cwd });
  assert.equal(run.code, 0, run.stderr);
  assert.match(run.stdout, /MOCK LOOPBACK/);
  assert.match(run.stdout, /Tabla comparativa por dimensión/);
  const score = await node([path.join(LAB_DIR, "puntuar.mjs"), "--help"]);
  assert.equal(score.code, 0);
  const readme = await readFile(path.join(LAB_DIR, "README.md"), "utf8");
  assert.match(readme, /node lab\/evaluacion-v1\/evaluar\.mjs qwen3:8b/);
  assert.match(readme, /node lab\/evaluacion-v1\/evaluar\.mjs qwen3\.5:4b/);
  assert.match(readme, /node lab\/evaluacion-v1\/puntuar\.mjs/);
});
