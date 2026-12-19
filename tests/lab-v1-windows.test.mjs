import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { decodeText, readJson, safePathSegment } from "../lab/evaluacion-v1/lib/io.mjs";
import { LAB_DIR } from "../lab/evaluacion-v1/lib/suite.mjs";
import { reviewPathFor } from "../lab/evaluacion-v1/lib/runner.mjs";
import { LAB_TEST_FILES } from "../lab/evaluacion-v1/self-test.mjs";
import { reviewAll, tempDir } from "./lab-v1-helpers.mjs";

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

const script = name => path.join(LAB_DIR, name);

test("nombres de modelo de Ollama se convierten en nombres de carpeta válidos en Windows", () => {
  assert.equal(safePathSegment("qwen2.5:7b"), "qwen2.5_7b");
  assert.equal(safePathSegment("hf.co/org/Model-GGUF:Q4_K_M"), "hf.co_org_Model-GGUF_Q4_K_M");
  assert.equal(safePathSegment('a<b>c"d|e?f*g'), "a_b_c_d_e_f_g");
  assert.equal(safePathSegment("CON"), "_CON");
  assert.equal(safePathSegment("nul.json"), "_nul.json");
  assert.equal(safePathSegment("modelo. "), "modelo");
  assert.equal(safePathSegment(""), "modelo");
  assert.ok(safePathSegment("x".repeat(200)).length <= 80);
});

test("ficheros guardados por PowerShell 5.1 (UTF-16LE con BOM, UTF-8 con BOM) se leen igual", async t => {
  const value = { texto: "revisión en español: «sí»", n: 0.5 };
  const json = JSON.stringify(value);
  assert.deepEqual(JSON.parse(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, "utf16le")]))), value);
  assert.deepEqual(JSON.parse(decodeText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json, "utf8")]))), value);
  const be = Buffer.from(json, "utf16le");
  be.swap16();
  assert.deepEqual(JSON.parse(decodeText(Buffer.concat([Buffer.from([0xfe, 0xff]), be]))), value);
  const dir = await tempDir(t);
  const file = path.join(dir, "crlf.json");
  await writeFile(file, "\ufeff{\r\n  \"a\": 1\r\n}\r\n", "utf8");
  assert.deepEqual(await readJson(file), { a: 1 });
});

test("la plantilla de revisión se nombra junto al bruto en cualquier sistema", () => {
  assert.equal(path.basename(reviewPathFor(path.join("runs", "x", "raw.json"))), "review.json");
  assert.equal(path.basename(reviewPathFor(path.join("C", "baseline.json"))), "baseline.review.json");
  assert.equal(path.basename(reviewPathFor("salida")), "salida.review.json");
});

test("CLI de un paso sin shell, desde otro directorio y con etiqueta con ':'", async t => {
  const cwd = await tempDir(t);
  const runsDir = path.join(cwd, "runs con espacios");
  const run = await node([script("run-all.mjs"), "qwen2.5:7b", "--mock", "--runs-dir", runsDir], { cwd });
  assert.equal(run.code, 0, run.stderr);
  assert.match(run.stdout, /MOCK LOOPBACK — prueba de arnés\/CI; NO es una evaluación física/);
  assert.match(run.stdout, /36\/36 respuestas registradas · 0 fallos del modelo · 0 errores de ejecución/);
  const dirs = (await readdir(runsDir)).filter(name => name !== "ledger.jsonl");
  assert.equal(dirs.length, 1);
  assert.match(dirs[0], /^\d{8}T\d{6}Z-qwen2\.5_7b-mock$/);
  assert.ok(!dirs[0].includes(":"));

  const rawText = await readFile(path.join(runsDir, dirs[0], "raw.json"), "utf8");
  const raw = JSON.parse(rawText);
  assert.equal(raw.model.tag, "qwen2.5:7b");
  assert.equal(raw.evidenceClass, "harness_ci_mock");
  for (const secret of [os.homedir(), cwd, os.tmpdir()]) {
    assert.ok(!rawText.includes(JSON.stringify(secret).slice(1, -1)), "no se registran rutas absolutas locales");
  }
  assert.ok(!rawText.includes(JSON.stringify(os.hostname())), "no se registra el nombre del equipo");
  assert.ok(!/"(hostname|username|homedir|cwd)"/i.test(rawText));

  const review = JSON.parse(await readFile(path.join(runsDir, dirs[0], "review.json"), "utf8"));
  const reviewedPath = path.join(cwd, "revisado.json");
  // Windows PowerShell 5.1 `>` / Out-File default: UTF-16LE with BOM
  await writeFile(reviewedPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(reviewAll(review), null, 2).replace(/\n/g, "\r\n"), "utf16le")]));
  const reportPath = path.join(cwd, "informe.json");
  const score = await node([script("score.mjs"), reviewedPath, "--out", reportPath, "--markdown", path.join(cwd, "informe.md")], { cwd });
  assert.equal(score.code, 2, "el arnés mock nunca da baseline aceptado");
  assert.match(score.stdout, /PASA  allReviewed: 36\/36 tareas revisadas \(0 fallos del modelo con 0 automático\); 36\/36 revisiones lingüísticas/);
  assert.match(score.stdout, /FALLA physicalEvidence/);
  const report = JSON.parse(await readFile(reportPath, "utf8"));
  assert.equal(report.totals.reviewed, 36);
  assert.equal(report.gates.rawIntegrity.pass, true);

  const again = await node([script("score.mjs"), reviewedPath, "--out", reportPath], { cwd });
  assert.equal(again.code, 1);
  assert.match(again.stderr, /No se sobrescribe informe\.json/);

  const stdoutReport = await node([script("score.mjs"), reviewedPath], { cwd });
  assert.equal(JSON.parse(stdoutReport.stdout).reportSha256, report.reportSha256, "mismo informe por stdout y por --out");
});

test("envoltorios compatibles run.mjs / run-dialogues.mjs no sobrescriben la salida legada", async t => {
  const cwd = await tempDir(t);
  const first = await node([script("run.mjs"), "kort-lab-mock:latest", "baseline.json", "--mock"], { cwd });
  assert.equal(first.code, 0, first.stderr);
  const before = await readFile(path.join(cwd, "baseline.json"), "utf8");
  assert.equal(JSON.parse(before).results.length, 30);
  const second = await node([script("run.mjs"), "kort-lab-mock:latest", "baseline.json", "--mock"], { cwd });
  assert.equal(second.code, 1);
  assert.match(second.stderr, /No se sobrescribe baseline\.json/);
  assert.equal(await readFile(path.join(cwd, "baseline.json"), "utf8"), before);

  const dialogues = await node([script("run-dialogues.mjs"), "kort-lab-mock:latest", "dialogues-results.json", "--mock"], { cwd });
  assert.equal(dialogues.code, 0, dialogues.stderr);
  const score = await node([script("score.mjs"), "baseline.review.json", "dialogues-results.review.json"], { cwd });
  assert.equal(score.code, 2);
  assert.equal(JSON.parse(score.stdout).totals.scenarios, 36);
});

test("errores de uso salen con código 1 y mensaje claro", async () => {
  const noModel = await node([script("run-all.mjs")]);
  assert.equal(noModel.code, 1);
  assert.match(noModel.stderr, /Uso: node lab\/evaluacion-v1\/run-all\.mjs MODEL/);
  const unknown = await node([script("run-all.mjs"), "m", "--bogus"]);
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /--bogus/);
  const remote = await node([script("run-all.mjs"), "m", "--endpoint", "http://10.0.0.5:11434"]);
  assert.equal(remote.code, 1);
  assert.match(remote.stderr, /loopback/);
  assert.ok(!/\n\s+at /.test(remote.stderr));
  const think = await node([script("run-all.mjs"), "m", "--think", "quizá"]);
  assert.equal(think.code, 1);
  assert.match(think.stderr, /--think debe ser off, on o default/);
  const help = await node([script("score.mjs"), "--help"]);
  assert.equal(help.code, 0);
  const missing = await node([script("score.mjs"), "no-existe.json"]);
  assert.equal(missing.code, 1);
  assert.ok(!/\n\s+at /.test(missing.stderr), "sin traza de pila para errores de entrada");
});

test("los comandos del README funcionan igual en PowerShell 5.1, CMD y bash", async () => {
  const readme = (await readFile(path.join(LAB_DIR, "README.md"), "utf8")).replace(/\r\n/g, "\n");
  const blocks = [...readme.matchAll(/```(powershell|cmd|bat)\n([\s\S]*?)```/g)].map(m => m[2]);
  assert.ok(blocks.length >= 2);
  const commands = blocks.flatMap(block => block.split(/\r?\n/)).map(line => line.trim()).filter(line => line && !line.startsWith("#") && !line.startsWith("REM"));
  assert.ok(commands.length >= 4);
  for (const command of commands) {
    assert.match(command, /^node lab\/evaluacion-v1\/[\w-]+\.mjs( |$)/, command);
    // `&&` does not exist in Windows PowerShell 5.1; `<`, `>` and `|` are redirections in CMD.
    assert.doesNotMatch(command, /&&|[<>|]|\$\(|`|\\$|\bexport\b|\bsudo\b|~\//, command);
    const file = command.split(" ")[1];
    await readFile(path.join(LAB_DIR, "..", "..", file));
  }
  assert.match(readme, /node lab\/evaluacion-v1\/run-all\.mjs MODEL/);
});

test("self-test.mjs ejecuta todas las pruebas del laboratorio sin globs de shell", () => {
  const names = LAB_TEST_FILES.map(file => path.basename(file));
  assert.deepEqual(names, ["lab-v1-runner.test.mjs", "lab-v1-scoring.test.mjs", "lab-v1-suite.test.mjs", "lab-v1-thinking.test.mjs", "lab-v1-windows.test.mjs"]);
  assert.ok(LAB_TEST_FILES.every(file => path.isAbsolute(file)));
});
