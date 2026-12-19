import { readFile, rm } from "node:fs/promises";
import { writeAtomic } from "../durable-file.mjs";
import { isSealed, openText, sealText } from "../seal.mjs";
import { pathExists } from "./paths.mjs";

export async function readTextFile(file) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export async function readBytes(file) {
  try {
    return await readFile(file);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export async function readJsonStore(file, { key = null, label = null } = {}) {
  const bytes = await readBytes(file);
  if (!bytes) return { exists: false, sealed: false, data: null, raw: null };
  if (isSealed(bytes)) {
    if (!key) throw new Error(`No hay clave para abrir ${file}`);
    const text = openText(bytes, key, label);
    return { exists: true, sealed: true, data: JSON.parse(text), raw: text };
  }
  const raw = bytes.toString("utf8");
  return { exists: true, sealed: false, data: JSON.parse(raw), raw };
}

export async function writeJsonStore(file, data, { key = null, label = null, sealed = false } = {}) {
  const json = JSON.stringify(data, null, 2) + "\n";
  const payload = sealed && key ? sealText(json, key, label) : json;
  await writeAtomic(file, payload);
}

export async function writeTextStore(file, text) {
  await writeAtomic(file, text.endsWith("\n") ? text : `${text}\n`);
}

export async function removeIfExists(file) {
  if (await pathExists(file)) await rm(file, { force: true, recursive: true });
}

export function emptyFinanceLedger() {
  return { schema: "kortia-finance-ledger-v1", entries: [], monthTotals: {} };
}

export function emptyMissionLedger() {
  return { schema: "kort-mission-ledger-v1", missions: {}, byIdempotencyKey: {} };
}

export function emptyDirectorHistory() {
  return { schema: "kort-director-history-v1", lessons: [], decisions: [] };
}

export function recomputeMonthTotals(entries) {
  const monthTotals = {};
  for (const entry of entries) {
    const monthKey = entry.monthKey ?? entry.impact?.monthKey;
    if (!monthKey || !entry.impact) continue;
    const month = monthTotals[monthKey] ?? {
      deductibleExpenseCents: 0,
      nonDeductibleExpenseCents: 0,
      vatSupportedCents: 0,
      netCashDeltaCents: 0,
      estimatedIrpfImpactCents: 0
    };
    month.deductibleExpenseCents += entry.impact.expenses?.deductibleExpenseCents ?? 0;
    month.nonDeductibleExpenseCents += entry.impact.expenses?.nonDeductibleExpenseCents ?? 0;
    month.vatSupportedCents += entry.impact.taxes?.vatSupportedCents ?? 0;
    month.netCashDeltaCents += entry.impact.liquidity?.immediateNetCashDeltaCents ?? 0;
    month.estimatedIrpfImpactCents += entry.impact.taxes?.estimatedIrpfImpactCents ?? 0;
    monthTotals[monthKey] = month;
  }
  return monthTotals;
}
