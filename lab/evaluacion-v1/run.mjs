#!/usr/bin/env node
import { runCli } from "./lib/cli.mjs";

const usage = `Uso: node lab/evaluacion-v1/run.mjs MODEL [salida.json] [--endpoint URL] [--timeout-ms N] [--mock]
Solo los 30 escenarios individuales. Para los 36 en un paso usa run-all.mjs.`;

process.exitCode = await runCli({ argv: process.argv.slice(2), kinds: ["individual"], usage, allowLegacyOutput: true });
