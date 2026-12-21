#!/usr/bin/env node
/**
 * Recorrido reproducible M09. Solo datos sintéticos; no envía correo.
 */
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runM09PrimerDia } from "../src/mission/m09-primer-dia.mjs";

const home = process.argv[2] ?? (await mkdtemp(path.join(tmpdir(), "kort-m09-cli-")));
const report = await runM09PrimerDia({ home, keepHome: Boolean(process.argv[2]) });
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(report.ok ? 0 : 1);
