import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { scanSensitiveData, sha256Json } from "./mission-contract.mjs";

const LEDGER_SCHEMA = "kortia-finance-ledger-v1";
const RECEIPT_SCHEMA = "kortia-invoice-receipt-v1";

function canonicalize(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    sorted[key] = canonicalize(value[key]);
  }
  return sorted;
}

function assertIntCents(name, value) {
  if (!Number.isInteger(value)) {
    throw new Error(`${name} debe ser un entero en céntimos (fail-closed)`);
  }
}

function assertBps(name, value) {
  if (!Number.isInteger(value) || value < 0 || value > 10000) {
    throw new Error(`${name} debe ser basis points entre 0 y 10000`);
  }
}

export function validateInvoiceInput(input) {
  if (!input || typeof input !== "object") {
    throw new Error("Factura inválida: se esperaba objeto estructurado");
  }
  const baseImposableCents = input.baseImposableCents;
  assertIntCents("baseImposableCents", baseImposableCents);
  if (baseImposableCents < 0) throw new Error("baseImposableCents no puede ser negativa");

  const vatRateBps =
    typeof input.vatRateBps === "number" ? input.vatRateBps : 2100;
  assertBps("vatRateBps", vatRateBps);

  const irpfRetentionBps =
    typeof input.irpfRetentionBps === "number" ? input.irpfRetentionBps : 0;
  assertBps("irpfRetentionBps", irpfRetentionBps);

  const category = String(input.category ?? "gasto_general").trim();
  if (!category) throw new Error("La categoría de factura es obligatoria");

  const deductible = input.deductible !== false;
  const date = String(input.date ?? "").trim();
  if (!date || !Number.isFinite(Date.parse(date))) {
    throw new Error("La factura requiere fecha ISO válida (date)");
  }
  const currency = String(input.currency ?? "EUR").trim().toUpperCase();
  if (currency !== "EUR") {
    throw new Error("Solo EUR soportado en el puente determinista v1 (fail-closed)");
  }
  const documentSourceId = String(input.documentSourceId ?? input.sourceId ?? "").trim();
  if (!documentSourceId) {
    throw new Error("documentSourceId / sourceId obligatorio para trazabilidad");
  }

  const findings = scanSensitiveData(JSON.stringify(input));
  if (findings.length > 0) {
    const err = new Error(
      `BLOQUEO_PRIVACIDAD: datos sensibles en factura (${findings.join(", ")})`
    );
    err.code = "SENSITIVE_DATA_LEAK_BLOCKED";
    err.findings = findings;
    throw err;
  }

  return {
    baseImposableCents,
    vatRateBps,
    irpfRetentionBps,
    category,
    deductible,
    date,
    currency,
    documentSourceId,
    documentOrigin: String(input.documentOrigin ?? "usuario_estructurado").trim()
  };
}

/**
 * Cálculo 100 % determinista y auditable (sin LLM).
 * IRPF marginal es configurable y se etiqueta como estimación local, no WealthOs.
 */
export function computeInvoiceImpact(invoice, config = {}) {
  const normalized = validateInvoiceInput(invoice);
  const marginalIrpfBps =
    typeof config.marginalIrpfBps === "number" ? config.marginalIrpfBps : 3700;
  assertBps("marginalIrpfBps", marginalIrpfBps);

  const vatAmountCents = Math.round(
    (normalized.baseImposableCents * normalized.vatRateBps) / 10000
  );
  const grossCents = normalized.baseImposableCents + vatAmountCents;
  const irpfRetentionCents = Math.round(
    (normalized.baseImposableCents * normalized.irpfRetentionBps) / 10000
  );
  const netPaidCents = grossCents - irpfRetentionCents;

  const deductibleExpenseCents = normalized.deductible ? normalized.baseImposableCents : 0;
  const nonDeductibleExpenseCents = normalized.deductible ? 0 : normalized.baseImposableCents;

  const vatSupportedCents = vatAmountCents;
  const estimatedIrpfImpactCents = Math.round(
    (deductibleExpenseCents * marginalIrpfBps) / 10000
  );

  const monthKey = normalized.date.slice(0, 7);

  return {
    schema: "kortia-invoice-impact-v1",
    engine: "deterministic_local_v1",
    wealthOsDelegationReady: true,
    labels: {
      irpf: "estimacion_determinista_marginal_local_no_wealthos",
      iva: "iva_soportado_liquidacion_local",
      liquidez: "caja_neta_inmediata"
    },
    monthKey,
    expenses: {
      deductibleExpenseCents,
      nonDeductibleExpenseCents,
      monthlyDeltaCents: deductibleExpenseCents + nonDeductibleExpenseCents
    },
    taxes: {
      vatSupportedCents,
      vatRateBps: normalized.vatRateBps,
      irpfRetentionCents,
      estimatedIrpfImpactCents,
      marginalIrpfBps,
      estimatedIrpfDisclaimer:
        "Estimación IRPF determinista según tipo marginal configurable; contrastar con WealthOs TaxCoreEngine."
    },
    liquidity: {
      immediateNetCashDeltaCents: -netPaidCents,
      netPaidCents,
      grossCents
    },
    invoice: normalized
  };
}

function formatEuro(cents) {
  const value = cents / 100;
  return new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: "EUR"
  }).format(value);
}

export function formatInvoiceImpactExplanation(impact) {
  const inv = impact.invoice;
  return [
    `Factura incorporada (${inv.documentSourceId}) · ${inv.date} · ${inv.category}.`,
    `Gastos: deducible ${formatEuro(impact.expenses.deductibleExpenseCents)} · no deducible ${formatEuro(impact.expenses.nonDeductibleExpenseCents)} · delta mensual ${formatEuro(impact.expenses.monthlyDeltaCents)}.`,
    `Impuestos (determinista local): IVA soportado ${formatEuro(impact.taxes.vatSupportedCents)} (${impact.taxes.vatRateBps / 100} %) · retención IRPF ${formatEuro(impact.taxes.irpfRetentionCents)} · impacto IRPF estimado ${formatEuro(impact.taxes.estimatedIrpfImpactCents)} (${impact.taxes.marginalIrpfBps / 100} % marginal, ${impact.labels.irpf}).`,
    `Liquidez: salida neta inmediata ${formatEuro(-impact.liquidity.immediateNetCashDeltaCents)} · bruto ${formatEuro(impact.liquidity.grossCents)}.`,
    "Listo para sincronizar payload estructurado con la vista Kortia / WealthOs MonthlyFinancialTruth."
  ].join("\n");
}

async function atomicWriteJson(filePath, payload) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(payload, null, 2), "utf8");
  await rename(tmp, filePath);
}

async function readLedger(ledgerPath) {
  try {
    const raw = await readFile(ledgerPath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      schema: parsed.schema ?? LEDGER_SCHEMA,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      monthTotals: parsed.monthTotals ?? {}
    };
  } catch (error) {
    if (error?.code === "ENOENT") {
      return { schema: LEDGER_SCHEMA, entries: [], monthTotals: {} };
    }
    throw error;
  }
}

function buildReceipt(invoice, impact) {
  const body = {
    schema: RECEIPT_SCHEMA,
    sourceId: invoice.documentSourceId,
    invoice,
    impact: {
      expenses: impact.expenses,
      taxes: {
        vatSupportedCents: impact.taxes.vatSupportedCents,
        estimatedIrpfImpactCents: impact.taxes.estimatedIrpfImpactCents,
        irpfRetentionCents: impact.taxes.irpfRetentionCents
      },
      liquidity: impact.liquidity
    },
    recordedAt: new Date().toISOString()
  };
  return { ...body, receiptSha256: sha256Json(body) };
}

export async function createKortiaFinanceBridge(options = {}) {
  const dataDir = path.resolve(options.dataDir ?? ".");
  const ledgerPath = path.join(dataDir, "kortia-finance-ledger.json");
  const marginalIrpfBps = options.marginalIrpfBps ?? 3700;

  return {
    dataDir,
    ledgerPath,

    computeImpact(invoice) {
      return computeInvoiceImpact(invoice, { marginalIrpfBps });
    },

    async incorporateInvoice(invoice) {
      const impact = computeInvoiceImpact(invoice, { marginalIrpfBps });
      const receipt = buildReceipt(impact.invoice, impact);
      const ledger = await readLedger(ledgerPath);

      const duplicate = ledger.entries.find((e) => e.sourceId === receipt.sourceId);
      if (duplicate) {
        const err = new Error(
          `BLOQUEO_IDEMPOTENCIA: factura ya incorporada (${receipt.sourceId})`
        );
        err.code = "DUPLICATE_INVOICE";
        err.existing = duplicate;
        throw err;
      }

      const entry = {
        sourceId: receipt.sourceId,
        receiptSha256: receipt.receiptSha256,
        monthKey: impact.monthKey,
        impact,
        receipt,
        recordedAt: receipt.recordedAt
      };
      ledger.entries.push(entry);

      const month = ledger.monthTotals[impact.monthKey] ?? {
        deductibleExpenseCents: 0,
        nonDeductibleExpenseCents: 0,
        vatSupportedCents: 0,
        netCashDeltaCents: 0,
        estimatedIrpfImpactCents: 0
      };
      month.deductibleExpenseCents += impact.expenses.deductibleExpenseCents;
      month.nonDeductibleExpenseCents += impact.expenses.nonDeductibleExpenseCents;
      month.vatSupportedCents += impact.taxes.vatSupportedCents;
      month.netCashDeltaCents += impact.liquidity.immediateNetCashDeltaCents;
      month.estimatedIrpfImpactCents += impact.taxes.estimatedIrpfImpactCents;
      ledger.monthTotals[impact.monthKey] = month;

      await atomicWriteJson(ledgerPath, ledger);

      const monthProjection = { ...month };
      return {
        impact,
        receipt,
        monthProjection,
        kortiaPayload: {
          schema: "kortia-finance-update-v1",
          sourceId: receipt.sourceId,
          receiptSha256: receipt.receiptSha256,
          monthKey: impact.monthKey,
          expenses: impact.expenses,
          taxes: impact.taxes,
          liquidity: {
            ...impact.liquidity,
            projectedMonthNetCashDeltaCents: monthProjection.netCashDeltaCents
          },
          monthTotals: monthProjection
        },
        explanation: formatInvoiceImpactExplanation(impact)
      };
    },

    async listEntries() {
      const ledger = await readLedger(ledgerPath);
      return ledger.entries;
    },

    async getMonthTotals(monthKey) {
      const ledger = await readLedger(ledgerPath);
      return ledger.monthTotals[monthKey] ?? null;
    },

    async reloadLedger() {
      return readLedger(ledgerPath);
    }
  };
}

/**
 * Parsea JSON embebido en mensaje de chat «incorpora factura {…}».
 */
export function parseInvoiceFromUserText(text) {
  const raw = String(text ?? "").trim();
  const jsonStart = raw.indexOf("{");
  if (jsonStart < 0) {
    throw new Error("Falta JSON estructurado de factura tras «incorpora factura»");
  }
  const slice = raw.slice(jsonStart);
  let parsed;
  try {
    parsed = JSON.parse(slice);
  } catch {
    throw new Error("JSON de factura no válido");
  }
  return validateInvoiceInput(parsed);
}