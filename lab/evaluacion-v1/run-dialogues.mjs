#!/usr/bin/env node
import { runCli } from "./lib/cli.mjs";

const usage = `Uso: node lab/evaluacion-v1/run-dialogues.mjs MODEL [salida.json] [--endpoint URL] [--timeout-ms N] [--mock]
Solo los 6 escenarios longitudinales (contexto de una conversación, no memoria persistente). Para los 36 en un paso usa run-all.mjs.`;

process.exitCode = await runCli({ argv: process.argv.slice(2), kinds: ["dialogue"], usage, allowLegacyOutput: true });
