#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openComputeBudgetLedger } from "./compute-budget.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LEDGER_DIR = path.join(__dirname, "results");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = args.dir ? path.resolve(args.dir) : DEFAULT_LEDGER_DIR;
  const ledger = await openComputeBudgetLedger({ dir });

  if (args.verify) {
    const availableCcu = Number(args.ccu);
    const renewalDate = args.renewal;
    const verifiedRates = {};
    if (args.t4 !== undefined) verifiedRates.COLAB_T4 = Number(args.t4);
    if (args.l4 !== undefined) verifiedRates.COLAB_L4 = Number(args.l4);
    if (args.a100 !== undefined) verifiedRates.COLAB_A100_40GB = Number(args.a100);
    if (args.tpu !== undefined) verifiedRates.COLAB_TPU_V5E = Number(args.tpu);
    if (args.cpu !== undefined) verifiedRates.COLAB_CPU = Number(args.cpu);

    const summary = await ledger.recordAccountVerification({
      availableCcu,
      renewalDate,
      verifiedRates,
      source: args.source ?? "colab_ui_verified_by_user"
    });
    console.log(JSON.stringify({ action: "VERIFIED_AND_SAVED", filePath: ledger.filePath, summary }, null, 2));
    return;
  }

  const summary = ledger.summarizeUsage();
  console.log(JSON.stringify({ action: "STATUS", filePath: ledger.filePath, summary }, null, 2));
}

main().catch((err) => {
  console.error("ERROR:", err?.message ?? err);
  process.exit(1);
});
