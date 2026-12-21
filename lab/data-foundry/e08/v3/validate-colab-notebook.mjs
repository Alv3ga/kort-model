/**
 * Validador estructural y sintáctico del notebook QLoRA E08 v3 (0 CCU, CPU local).
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NB_PATH = path.join(__dirname, "..", "..", "notebooks", "e08_v3_qwen35_4b_qlora_pilot.ipynb");

export function validateE08V3ColabNotebook(nbPath = NB_PATH) {
  const nb = JSON.parse(fs.readFileSync(nbPath, "utf8"));
  const codeCells = nb.cells.filter((c) => c.cell_type === "code");
  const fullCode = codeCells.map((c) => c.source.join("")).join("\n\n");

  const requiredMarkers = [
    "BLOCKED_GPU_AND_BALANCE_UNVERIFIED",
    "Qwen/Qwen3.5-4B",
    "FALLBACK_MODEL_IDS",
    "PILOT_MAX_SAMPLES",
    "1_base_model",
    "2_base_prompt_catalog",
    "3_qlora_adapted",
    "4_qlora_adapted_catalog_validators",
    "test_blind.jsonl",
    "runtime.unassign()"
  ];
  const missingMarkers = requiredMarkers.filter((m) => !fullCode.includes(m));

  // Verificación de sintaxis Python real con ast.parse
  execFileSync("python3", ["-c", "import ast, sys; ast.parse(sys.stdin.read())"], {
    input: fullCode,
    encoding: "utf8"
  });

  const passed = missingMarkers.length === 0 && codeCells.length >= 5;
  return {
    passed,
    notebookPath: nbPath,
    codeCellCount: codeCells.length,
    missingMarkers,
    pythonSyntaxValid: true
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = validateE08V3ColabNotebook();
  console.log(JSON.stringify(res, null, 2));
  if (!res.passed) process.exitCode = 1;
}
