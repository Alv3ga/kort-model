#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_ENDPOINT, DEFAULT_TIMEOUT_MS } from "./lib/ollama-client.mjs";
import { parseThink } from "./lib/cli.mjs";
import { REPO_DIR } from "./lib/runner.mjs";
import { loadQualitativeSuite } from "./lib/cualitativa-suite.mjs";
import { QUALITATIVE_MOCK_MODELS, startQualitativeMock } from "./lib/cualitativa-mock.mjs";
import { executeQualitativeRun, QualitativePreflightError } from "./lib/cualitativa-runner.mjs";
import { formatQualitativeMarkdown, scoreQualitativeRuns } from "./lib/cualitativa-informe.mjs";
import { writeJsonExclusive, writeTextExclusive } from "./lib/io.mjs";

const usage = `Uso: node lab/evaluacion-v1/evaluar.mjs MODEL [--endpoint http://127.0.0.1:11434] [--timeout-ms 120000] [--think off|on|default] [--runs-dir DIR]
     node lab/evaluacion-v1/evaluar.mjs --mock --comparar
     node lab/evaluacion-v1/evaluar.mjs --mock
Evalúa la suite cualitativa (9 dimensiones). --mock --comparar ejecuta qwen3:8b y qwen3.5:4b contra el arnés y escribe la tabla. No es una evaluación física.`;

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      endpoint: { type: "string" },
      "timeout-ms": { type: "string" },
      "runs-dir": { type: "string" },
      think: { type: "string" },
      mock: { type: "boolean" },
      comparar: { type: "boolean" },
      help: { type: "boolean", short: "h" }
    }
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const mock = values.mock === true;
  const compare = values.comparar === true || (mock && positionals.length === 0);
  const models = compare
    ? [...QUALITATIVE_MOCK_MODELS]
    : positionals[0]
      ? [positionals[0]]
      : mock
        ? [QUALITATIVE_MOCK_MODELS[0]]
        : [];
  if (!models.length) throw new QualitativePreflightError(usage);

  const timeoutMs = values["timeout-ms"] ? Number(values["timeout-ms"]) : DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new QualitativePreflightError("--timeout-ms debe ser un entero positivo");
  const think = parseThink(values.think);
  const runsDir = values["runs-dir"]
    ? path.resolve(values["runs-dir"])
    : path.join(REPO_DIR, "runs", mock ? "lab-cualitativa-mock" : "lab-cualitativa");

  const suite = await loadQualitativeSuite();
  let mockServer;
  let endpoint = values.endpoint ?? DEFAULT_ENDPOINT;
  if (mock) {
    mockServer = await startQualitativeMock({ suite, models });
    endpoint = mockServer.url;
  }

  const rawPaths = [];
  let exitCode = 0;
  try {
    for (const model of models) {
      const result = await executeQualitativeRun({
        model,
        endpoint,
        timeoutMs,
        think,
        runsDir,
        suite,
        log: message => console.log(message)
      });
      rawPaths.push(result.rawPath);
      console.log(`Bruto: ${result.rawPath}`);
      console.log(`JSONL: ${result.jsonlPath}`);
      if (result.exitCode) exitCode = result.exitCode;
    }
    if (compare || rawPaths.length > 1) {
      const report = await scoreQualitativeRuns({ files: rawPaths, suite });
      const reportPath = path.join(runsDir, "comparativa.json");
      const markdownPath = path.join(runsDir, "comparativa.md");
      await writeJsonExclusive(reportPath, report);
      await writeTextExclusive(markdownPath, formatQualitativeMarkdown(report));
      console.log(`Comparativa: ${reportPath}`);
      console.log(`Markdown:    ${markdownPath}`);
      console.log(formatQualitativeMarkdown(report));
    } else {
      console.log("Siguiente paso: node lab/evaluacion-v1/puntuar.mjs " + rawPaths[0]);
    }
  } finally {
    await mockServer?.close();
  }
  return exitCode;
}

try {
  process.exitCode = await main();
} catch (error) {
  const expected =
    error instanceof QualitativePreflightError ||
    String(error?.code ?? "").startsWith("ERR_PARSE_ARGS") ||
    /loopback|think debe/.test(error?.message ?? "");
  console.error(expected ? error.message : error?.stack ?? String(error));
  process.exitCode = 1;
}
