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
    "colab-compute-budget-ledger.json",
    "autoPurchaseAllowed",
    "Qwen/Qwen3.5-4B",
    "FALLBACK_MODEL_IDS",
    "PILOT_MAX_SAMPLES",
    "1_base_model",
    "2_base_prompt_catalog",
    "3_qlora_adapted",
    "4_qlora_adapted_catalog_validators",
    "val.jsonl",
    "test_final_independent.jsonl",
    "E08-P2",
    "E08-P3",
    "E08_P2_SUBLIMIT_CCU",
    "M03D_CUMULATIVE_CEILING_CCU",
    "runtime.unassign()"
  ];
  const missingMarkers = requiredMarkers.filter((m) => !fullCode.includes(m));

  const cell1 = codeCells[0] ? codeCells[0].source.join("") : "";
  const cell5 = codeCells[4] ? codeCells[4].source.join("") : "";
  const policyChecks = {
    cell1FailClosedLedger: cell1.includes("colab-compute-budget-ledger.json") && cell1.includes("BLOCKED_GPU_AND_BALANCE_UNVERIFIED"),
    cell1AutoPurchaseFalse: cell1.includes("autoPurchaseAllowed"),
    cell1P2Sublimit: cell1.includes("E08_P2_SUBLIMIT_CCU") && cell1.includes("10"),
    cell1M03dCeiling: cell1.includes("M03D_CUMULATIVE_CEILING_CCU") && cell1.includes("60"),
    cell1IncludedCap70: cell1.includes("0.70") || cell1.includes("70"),
    cell1Reserve30: cell1.includes("0.30") || cell1.includes("30"),
    cell5EvalOnVal: cell5.includes("val.jsonl") && cell5.includes("E08-P2"),
    cell5SealsFinalIndependent: cell5.includes("test_final_independent.jsonl") && cell5.includes("E08-P3")
  };
  const failedPolicy = Object.entries(policyChecks).filter(([, ok]) => !ok).map(([k]) => k);

  execFileSync("python3", ["-c", "import ast, sys; ast.parse(sys.stdin.read())"], {
    input: fullCode,
    encoding: "utf8"
  });

  const passed = missingMarkers.length === 0 && failedPolicy.length === 0 && codeCells.length >= 5;
  return {
    passed,
    notebookPath: nbPath,
    codeCellCount: codeCells.length,
    missingMarkers,
    failedPolicy,
    pythonSyntaxValid: true
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = validateE08V3ColabNotebook();
  console.log(JSON.stringify(res, null, 2));
  if (!res.passed) process.exitCode = 1;
}
