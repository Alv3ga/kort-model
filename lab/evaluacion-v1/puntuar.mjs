#!/usr/bin/env node
import { parseArgs } from "node:util";
import { formatJson, writeJsonExclusive, writeTextExclusive } from "./lib/io.mjs";
import { formatQualitativeMarkdown, QualitativeScoringError, scoreQualitativeRuns } from "./lib/cualitativa-informe.mjs";

const usage = `Uso: node lab/evaluacion-v1/puntuar.mjs RESULTADO.json|RESULTADO.jsonl [OTRO.json ...] [--comparar] [--out informe.json] [--markdown informe.md]
Puntúa resultados de evaluar.mjs o JSON/JSONL reales del Acer y, con dos o más modelos, produce la tabla comparativa y la matriz de recomendación.`;

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      comparar: { type: "boolean" },
      out: { type: "string" },
      markdown: { type: "string" },
      help: { type: "boolean", short: "h" }
    }
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  if (!positionals.length) throw new QualitativeScoringError(usage);
  const report = await scoreQualitativeRuns({ files: positionals });
  if (values.out) await writeJsonExclusive(values.out, report);
  if (values.markdown) await writeTextExclusive(values.markdown, formatQualitativeMarkdown(report));
  if (values.out || values.markdown) {
    console.log(`Informe: ${[values.out, values.markdown].filter(Boolean).join(" · ")}`);
    console.log(`evidenceClass=${report.evidenceClass} · reportSha256=${report.reportSha256}`);
    if (positionals.length > 1 || values.comparar) console.log(formatQualitativeMarkdown(report));
  } else if (positionals.length > 1 || values.comparar) {
    process.stdout.write(formatQualitativeMarkdown(report));
  } else {
    process.stdout.write(formatJson(report));
  }
  return report.models.some(model => model.scenarios.some(row => row.state === "error" || row.state === "missing")) ? 2 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  const expected =
    error instanceof QualitativeScoringError ||
    error?.code === "ENOENT" ||
    String(error?.code ?? "").startsWith("ERR_PARSE_ARGS") ||
    /JSON no válido|No se sobrescribe|no íntegra|JSONL/.test(error?.message ?? "");
  console.error(expected ? error.message : error?.stack ?? String(error));
  process.exitCode = 1;
}
