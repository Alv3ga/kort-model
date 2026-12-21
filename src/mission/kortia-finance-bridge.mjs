import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256Json } from "./mission-contract.mjs";
import { validateInvoiceInput } from "./invoice-input.mjs";
import {
  createWealthOsFinanceClient,
  resolveWealthOsConnection
} from "./wealthos-finance-client.mjs";
import {
  WEALTHOS_INVOICE_CONFLICT,
  WEALTHOS_UNAVAILABLE
} from "./wealthos-invoice-contract.mjs";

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
  const lines = [];
  if (meta.explanation || impact.wealthOsExplanation) {
    lines.push(meta.explanation || impact.wealthOsExplanation);
  }
  lines.push(
    `Factura incorporada (${inv.documentSourceId}) · ${inv.date} · ${inv.category}.`,
    `Motor: ${engineLabel} (delegado WealthOs POST /api/kort/invoice-register, sin cálculo fiscal local en Kort).`,
    `Gastos: deducible ${formatEuro(impact.expenses.deductibleExpenseCents)} · no deducible ${formatEuro(impact.expenses.nonDeductibleExpenseCents)} · delta mensual ${formatEuro(impact.expenses.monthlyDeltaCents)}.`,
    `Impuestos (WealthOs): IVA neto ${formatEuro(impact.taxes.vatSupportedCents)} · reserva IRPF ${formatEuro(impact.taxes.estimatedIrpfImpactCents)}.`,
    `Liquidez: delta mensual ${formatEuro(impact.liquidity.immediateNetCashDeltaCents)} · bruto ${formatEuro(impact.liquidity.grossCents)}.`
  );
  return lines.join("\n");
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
    sourceId: meta.sourceId,
    invoiceId: invoice.documentSourceId,
    engineVersion: meta.engineVersion,
    wealthOsEndpoint: meta.wealthOsEndpoint ?? null,
    explanation: meta.explanation ?? null,
    deltas: meta.deltas ?? impact.deltas ?? null,
    trace: meta.trace ?? impact.trace ?? [],
    registration: meta.registration ?? null,
    persisted: meta.persisted ?? null,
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
  const connectionOptions = {
    wealthOsUrl: options.wealthOsUrl,
    credential: options.wealthOsCredential,
    token: options.wealthOsToken,
    env: options.env,
    discoveryPath: options.discoveryPath
  };
  let connection = await resolveWealthOsConnection(connectionOptions);
  const wealthOs = createWealthOsFinanceClient({
    wealthOsUrl: options.wealthOsUrl,
    initialUrl: connection.url,
    fetchImpl: options.fetchImpl,
    credential: options.wealthOsCredential ?? options.wealthOsToken,
    env: options.env,
    discoveryPath: options.discoveryPath,
    invoicePath: options.invoicePath,
    registerPath: options.registerPath,
    profileId: options.profileId,
    allowDefaultLoopback: options.allowDefaultLoopback
  });

  async function refreshWealthOsConnection() {
    connection = await resolveWealthOsConnection(connectionOptions);
    if (!connection.url && options.wealthOsUrl !== "") {
      try {
        await wealthOs.health();
        const preview = wealthOs.previewEndpoint;
        connection = {
          url: preview ? new URL(preview).origin : connection.url,
          token: connection.token,
          discovered: connection.discovered
        };
      } catch {
        /* fail-closed: el siguiente POST volverá a redescubrir */
      }
    }
    return connection;
  }

  function rethrowWealthOs(error) {
    if (error?.code) {
      const wrapped = new Error(error.message);
      wrapped.code = error.code;
      wrapped.httpStatus = error.httpStatus;
      wrapped.remoteError = error.remoteError;
      wrapped.conflictFields = error.conflictFields;
      wrapped.invoiceId = error.invoiceId;
      wrapped.retrySafe = error.retrySafe;
      throw wrapped;
    }
    throw error;
  }

  return {
    dataDir,
    ledgerPath,
    get wealthOsConfigured() {
      return Boolean(connection.url) || wealthOs.configured;
    },
    get wealthOsEndpoint() {
      return wealthOs.registerEndpoint ?? wealthOs.endpoint ?? null;
    },
    get wealthOsPreviewEndpoint() {
      return wealthOs.previewEndpoint ?? null;
    },
    get wealthOsRegisterEndpoint() {
      return wealthOs.registerEndpoint ?? null;
    },
    refreshWealthOsConnection,

    async health() {
      try {
        await refreshWealthOsConnection();
        return await wealthOs.health();
      } catch (error) {
        rethrowWealthOs(error);
      }
    },

    async computeImpact(invoice) {
      try {
        await refreshWealthOsConnection();
        const preview = await wealthOs.previewInvoiceImpact(invoice);
        return preview.impact;
      } catch (error) {
        rethrowWealthOs(error);
      }
    },

    async previewInvoice(invoice) {
      try {
        await refreshWealthOsConnection();
        return await wealthOs.previewInvoiceImpact(invoice);
      } catch (error) {
        rethrowWealthOs(error);
      }
    },

    async incorporateInvoice(invoice) {
      let delegated;
      try {
        await refreshWealthOsConnection();
        delegated = await wealthOs.registerInvoice(invoice);
      } catch (error) {
        rethrowWealthOs(error);
      }

      const { impact, engineVersion, sourceId, explanation, deltas, trace, registration, persisted } =
        delegated;

      const receipt = buildReceipt(impact.invoice, impact, {
        sourceId,
        engineVersion,
        explanation,
        deltas,
        trace,
        registration,
        persisted,
        wealthOsEndpoint: wealthOs.registerEndpoint ?? wealthOs.endpoint
      });
      const ledger = await readLedger(ledgerPath);

      const duplicate = ledger.entries.find((e) => e.sourceId === receipt.sourceId);
      if (duplicate) {
        if (registration === "idempotent_replay") {
          const monthProjection = ledger.monthTotals[duplicate.monthKey] ?? null;
          return {
            impact: duplicate.impact,
            receipt: duplicate.receipt,
            engineVersion: duplicate.engineVersion,
            monthProjection,
            registration: "idempotent_replay",
            kortiaPayload: {
              schema: "kortia-finance-update-v1",
              sourceId: duplicate.sourceId,
              engineVersion: duplicate.engineVersion,
              receiptSha256: duplicate.receiptSha256,
              monthKey: duplicate.monthKey,
              expenses: duplicate.impact.expenses,
              taxes: duplicate.impact.taxes,
              liquidity: {
                ...duplicate.impact.liquidity,
                projectedMonthNetCashDeltaCents: monthProjection?.netCashDeltaCents ?? 0
              },
              monthTotals: monthProjection,
              delegatedFrom: "wealthos",
              registration: "idempotent_replay"
            },
            explanation: formatInvoiceImpactExplanation(duplicate.impact, {
              engineVersion: duplicate.engineVersion,
              explanation: duplicate.receipt?.explanation
            })
          };
        }
        const err = new Error(
          `BLOQUEO_IDEMPOTENCIA: factura ya incorporada (${receipt.sourceId})`
        );
        err.code = WEALTHOS_INVOICE_CONFLICT;
        err.httpStatus = 409;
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
        registration: registration ?? "created",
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
          delegatedFrom: "wealthos",
          registration: registration ?? "created"
        },
        explanation: formatInvoiceImpactExplanation(impact, {
          ...explanationMeta,
          explanation
        })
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
    },

    client: wealthOs,

    async positionCurrent(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.positionCurrent(payload, requestOptions);
    },
    async cashflowMonthly(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.cashflowMonthly(payload, requestOptions);
    },
    async taxPreview(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.taxPreview(payload, requestOptions);
    },
    async creatorEvaluate(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.creatorEvaluate(payload, requestOptions);
    },
    async scenarioSimulate(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.scenarioSimulate(payload, requestOptions);
    },
    async documentPropose(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.documentPropose(payload, requestOptions);
    },
    async events(query, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.events(query, requestOptions);
    },
    async cancel(requestId, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.cancel(requestId, requestOptions);
    },
    async realEstateSummary(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.realEstateSummary(payload, requestOptions);
    },
    async realEstateScenarios(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.realEstateScenarios(payload, requestOptions);
    },
    async realEstateDossier(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.realEstateDossier(payload, requestOptions);
    },
    async patrimonyEvolution(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.patrimonyEvolution(payload, requestOptions);
    },
    async liquidityBreakdown(payload, requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.liquidityBreakdown(payload, requestOptions);
    },
    async revoke(requestOptions) {
      await refreshWealthOsConnection();
      return wealthOs.revoke(requestOptions);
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