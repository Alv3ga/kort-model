import path from "node:path";
import { parseArgs } from "node:util";
import { executeRun, PreflightError, REPO_DIR } from "./runner.mjs";
import { DEFAULT_ENDPOINT, DEFAULT_TIMEOUT_MS } from "./ollama-client.mjs";
import { MOCK_MODEL, startMockOllama } from "./mock-ollama.mjs";

const RUN_OPTIONS = {
  endpoint: { type: "string" },
  "timeout-ms": { type: "string" },
  "runs-dir": { type: "string" },
  output: { type: "string" },
  mock: { type: "boolean" },
  think: { type: "string" },
  "num-predict": { type: "string" },
  "num-ctx": { type: "string" },
  "legacy-options": { type: "boolean" },
  help: { type: "boolean", short: "h" }
};

function parsePositiveInt(value, name) {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new PreflightError(`${name} debe ser un entero positivo`);
  return number;
}

export function parseThink(value) {
  if (value === undefined) return false;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "off" || normalized === "false") return false;
  if (normalized === "on" || normalized === "true") return true;
  if (normalized === "default") return null;
  throw new PreflightError("--think debe ser off, on o default");
}

export function parseRunArgs(argv, { allowLegacyOutput = false } = {}) {
  const { values, positionals } = parseArgs({ args: argv, options: RUN_OPTIONS, allowPositionals: true, strict: true });
  const maxPositionals = allowLegacyOutput ? 2 : 1;
  if (positionals.length > maxPositionals) throw new PreflightError(`Argumentos sobrantes: ${positionals.slice(maxPositionals).join(" ")}`);
  const model = positionals[0] ?? (values.mock ? MOCK_MODEL : undefined);
  return {
    help: values.help === true,
    mock: values.mock === true,
    model,
    endpoint: values.endpoint ?? DEFAULT_ENDPOINT,
    timeoutMs: parsePositiveInt(values["timeout-ms"], "--timeout-ms") ?? DEFAULT_TIMEOUT_MS,
    think: parseThink(values.think),
    numPredict: parsePositiveInt(values["num-predict"], "--num-predict"),
    numCtx: parsePositiveInt(values["num-ctx"], "--num-ctx"),
    legacyOptions: values["legacy-options"] === true,
    runsDir: values["runs-dir"] ? path.resolve(values["runs-dir"]) : path.join(REPO_DIR, "runs", values.mock ? "lab-v1-mock" : "lab-v1"),
    output: values.output ?? (allowLegacyOutput ? positionals[1] : undefined)
  };
}

export async function runCli({ argv, kinds, usage, allowLegacyOutput = false }) {
  let mock;
  try {
    const args = parseRunArgs(argv, { allowLegacyOutput });
    if (args.help) {
      console.log(usage);
      return 0;
    }
    if (!args.model) throw new PreflightError(usage);
    let endpoint = args.endpoint;
    if (args.mock) {
      mock = await startMockOllama({ models: [...new Set([MOCK_MODEL, args.model])] });
      endpoint = mock.url;
    }
    const result = await executeRun({
      model: args.model,
      kinds,
      endpoint,
      timeoutMs: args.timeoutMs,
      think: args.think,
      numPredict: args.numPredict,
      numCtx: args.numCtx,
      legacyOptions: args.legacyOptions,
      runsDir: args.runsDir,
      rawPath: args.output,
      log: message => console.log(message)
    });
    const { summary } = result.raw;
    console.log(`Bruto:    ${result.rawPath}`);
    console.log(`Revisión: ${result.reviewPath}`);
    if (result.ledgerPath) {
      console.log(`Registro: ${result.ledgerPath}${result.historicalReference ? " (primera ejecución: referencia histórica)" : ""}`);
    }
    console.log(`${summary.recorded}/${summary.total} respuestas registradas · ${summary.modelFailures} fallos del modelo · ${summary.errors} errores de ejecución${summary.errors + summary.modelFailures ? " " + JSON.stringify(summary.errorsByKind) : ""}`);
    console.log("Siguiente paso: revisión humana del fichero de revisión y después score.mjs. Ninguna capacidad de runtime queda verificada por esta ejecución.");
    return result.exitCode;
  } catch (error) {
    const expected = error instanceof PreflightError || String(error?.code ?? "").startsWith("ERR_PARSE_ARGS");
    console.error(expected ? error.message : error?.stack ?? String(error));
    return 1;
  } finally {
    await mock?.close();
  }
}
