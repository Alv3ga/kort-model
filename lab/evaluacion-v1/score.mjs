#!/usr/bin/env node
import { parseArgs } from "node:util";
import { readJson, formatJson, writeJsonExclusive, writeTextExclusive } from "./lib/io.mjs";
import { loadSuite } from "./lib/suite.mjs";
import { formatMarkdown, scoreUnified, ScoringInputError } from "./lib/scoring.mjs";

const usage = `Uso: node lab/evaluacion-v1/score.mjs REVISADO.json [REVISADO2.json] [--raw BRUTO.json ...] [--metadata META.json] [--reference INFORME_REF.json] [--out informe.json] [--markdown informe.md]
Puntúa los 36 escenarios en las 7 dimensiones. Acepta la revisión de run-all.mjs o, para ejecuciones antiguas, las dos salidas legado de run.mjs y run-dialogues.mjs.
Salida: 0 baseline aceptado · 2 no aceptado (pendientes, errores o casos críticos) · 1 entrada inválida.`;

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      raw: { type: "string", multiple: true },
      metadata: { type: "string" },
      reference: { type: "string" },
      out: { type: "string" },
      markdown: { type: "string" },
      help: { type: "boolean", short: "h" }
    }
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  if (!positionals.length) throw new ScoringInputError(usage);
  const suite = await loadSuite();
  const report = scoreUnified({
    suite,
    docs: await Promise.all(positionals.map(readJson)),
    rawDocs: await Promise.all((values.raw ?? []).map(readJson)),
    declaredMetadata: values.metadata ? await readJson(values.metadata) : null,
    reference: values.reference ? await readJson(values.reference) : null
  });
  if (values.out) await writeJsonExclusive(values.out, report);
  if (values.markdown) await writeTextExclusive(values.markdown, formatMarkdown(report));
  if (values.out || values.markdown) {
    console.log(`Informe: ${[values.out, values.markdown].filter(Boolean).join(" · ")}`);
    for (const [name, g] of Object.entries(report.gates)) console.log(`${g.pass ? "PASA " : "FALLA"} ${name}: ${g.detail}`);
    console.log(`baselineAccepted=${report.baselineAccepted} · reportSha256=${report.reportSha256}`);
  } else {
    process.stdout.write(formatJson(report));
  }
  return report.baselineAccepted ? 0 : 2;
}

try {
  process.exitCode = await main();
} catch (error) {
  const expected = error instanceof ScoringInputError || error?.code === "ENOENT" || String(error?.code ?? "").startsWith("ERR_PARSE_ARGS") || /JSON no válido|No se sobrescribe|no íntegra/.test(error?.message ?? "");
  console.error(expected ? error.message : error?.stack ?? String(error));
  process.exitCode = 1;
}
