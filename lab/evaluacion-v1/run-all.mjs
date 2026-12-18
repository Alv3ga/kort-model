#!/usr/bin/env node
import { runCli } from "./lib/cli.mjs";

const usage = `Uso: node lab/evaluacion-v1/run-all.mjs MODEL [--endpoint http://127.0.0.1:11434] [--timeout-ms 120000] [--runs-dir DIR] [--output raw.json]
     node lab/evaluacion-v1/run-all.mjs --mock   (arnés con servidor mock loopback; NO es evaluación física)
Ejecuta los 36 escenarios (30 individuales + 6 longitudinales) y guarda bruto y plantilla de revisión sin sobrescribir ejecuciones previas.`;

process.exitCode = await runCli({ argv: process.argv.slice(2), kinds: ["individual", "dialogue"], usage });
