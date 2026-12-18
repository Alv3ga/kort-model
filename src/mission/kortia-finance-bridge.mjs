import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256Json } from "./mission-contract.mjs";
import { validateInvoiceInput } from "./invoice-input.mjs";
import {
  createWealthOsFinanceClient,
  resolveWealthOsUrlFromEnv
} from "./wealthos-finance-client.mjs";
import { WEALTHOS_UNAVAILABLE } from "./wealthos-invoice-contract.mjs";

const LEDGER_SCHEMA = "kortia-finance-ledger-v1";
const RECEIPT_SCHEMA = "kortia-invoice-receipt-v1";

export { validateInvoiceInput } from "./invoice-input.mjs";

/**
 * @deprecated Kort no calcula impuestos localmente; usar WealthOs vía createKortiaFinanceBridge.
 */
export function computeInvoiceImpact() {
  throw new Error(
    "computeInvoiceImpact eliminado: delegación obligatoria a WealthOs (KORT_WEALTHOS_URL loopback)."
  );
}

function formatEuro(cents) {
  const value = cents / 100;
  return new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: "EUR"
  }).format(value);
}

export function formatInvoiceImpactExplanation(impact, meta = {}) {
  const inv = impact.invoice;
  const engineLabel = meta.engineVersion ?? impact.engine ?? "wealthos";
  return [
    `Factura incorporada (${inv.documentSourceId}) · ${inv.date} · ${inv.category}.`,
    `Motor: ${engineLabel} (delegado WealthOs, sin cálculo fiscal local en Kort).`,
    `Gastos: deducible ${formatEuro(impact.expenses.deductibleExpenseCents)} · no deducible ${formatEuro(impact.expenses.nonDeductibleExpenseCents)} · delta mensual ${formatEuro(impact.expenses.monthlyDeltaCents)}.`,
    `Impuestos (WealthOs): IVA soportado ${formatEuro(impact.taxes.vatSupportedCents)} (${impact.taxes.vatRateBps / 100} %) · retención IRPF ${formatEuro(impact.taxes.irpfRetentionCents)} · impacto IRPF estimado ${formatEuro(impact.taxes.estimatedIrpfImpactCents)}.`,
    `Liquidez: salida neta inmediata ${formatEuro(-impact.liquidity.immediateNetCashDeltaCents)} · bruto ${formatEuro(impact.liquidity.grossCents)}.`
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

function buildReceipt(invoice, impact, meta) {
  const body = {
    schema: RECEIPT_SCHEMA,
    sourceId: invoice.documentSourceId,
    engineVersion: meta.engineVersion,
    wealthOsEndpoint: meta.wealthOsEndpoint ?? null,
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
  const wealthOsUrl =
    options.wealthOsUrl ?? resolveWealthOsUrlFromEnv(options.env) ?? null;
  const wealthOs = createWealthOsFinanceClient({
    wealthOsUrl,
    fetchImpl: options.fetchImpl,
    credential: options.wealthOsCredential
  });

  return {
    dataDir,
    ledgerPath,
    wealthOsConfigured: wealthOs.configured,
    wealthOsEndpoint: wealthOs.endpoint ?? null,

    async computeImpact(invoice) {
      const delegated = await wealthOs.delegateInvoiceImpact(invoice);
      return delegated.impact;
    },

    async incorporateInvoice(invoice) {
      let delegated;
      try {
        delegated = await wealthOs.delegateInvoiceImpact(invoice);
      } catch (error) {
        if (error?.code === WEALTHOS_UNAVAILABLE) {
          const wrapped = new Error(error.message);
          wrapped.code = WEALTHOS_UNAVAILABLE;
          throw wrapped;
        }
        throw error;
      }

      const { impact, engineVersion, sourceId } = delegated;
      if (sourceId !== impact.invoice.documentSourceId) {
        throw new Error("sourceId WealthOs no coincide con la factura (fail-closed)");
      }

      const receipt = buildReceipt(impact.invoice, impact, {
        engineVersion,
        wealthOsEndpoint: wealthOs.endpoint
      });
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
        engineVersion,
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
      const explanationMeta = { engineVersion };
      return {
        impact,
        receipt,
        engineVersion,
        monthProjection,
        kortiaPayload: {
          schema: "kortia-finance-update-v1",
          sourceId: receipt.sourceId,
          engineVersion,
          receiptSha256: receipt.receiptSha256,
          monthKey: impact.monthKey,
          expenses: impact.expenses,
          taxes: impact.taxes,
          liquidity: {
            ...impact.liquidity,
            projectedMonthNetCashDeltaCents: monthProjection.netCashDeltaCents
          },
          monthTotals: monthProjection,
          delegatedFrom: "wealthos"
        },
        explanation: formatInvoiceImpactExplanation(impact, explanationMeta)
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