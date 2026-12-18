/**
 * Contrato HTTP loopback Kort → WealthOs PR #131 (`handleKortInvoiceImpactLoopback`).
 * Kort no calcula IVA/IRPF: traduce unidades de entrada y persiste la respuesta.
 */

export const DEFAULT_WEALTHOS_INVOICE_PATH = "/__kortia/invoice-impact";

export const WEALTHOS_UNAVAILABLE = "WEALTHOS_UNAVAILABLE";

/** @deprecated usar DEFAULT_WEALTHOS_INVOICE_PATH */
export const WEALTHOS_INVOICE_PATH = DEFAULT_WEALTHOS_INVOICE_PATH;

/**
 * @param {string | URL} baseUrl Debe resolver a loopback (127.0.0.1 / localhost).
 */
export function assertWealthOsLoopbackUrl(baseUrl) {
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error("KORT_WEALTHOS_URL no es una URL válida (fail-closed)");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("KORT_WEALTHOS_URL debe ser http(s) loopback (fail-closed)");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new Error("KORT_WEALTHOS_URL restringido a loopback 127.0.0.1 (fail-closed)");
  }
  return parsed;
}

export function resolveWealthOsInvoicePath(env = process.env, override) {
  const raw = String(override ?? env.KORT_WEALTHOS_INVOICE_PATH ?? DEFAULT_WEALTHOS_INVOICE_PATH).trim();
  if (!raw.startsWith("/") || raw.includes("..") || raw.includes("\\")) {
    throw new Error("KORT_WEALTHOS_INVOICE_PATH inválida (fail-closed)");
  }
  return raw;
}

export function wealthOsInvoiceEndpoint(baseUrl, invoicePath = DEFAULT_WEALTHOS_INVOICE_PATH) {
  const parsed = assertWealthOsLoopbackUrl(baseUrl);
  const prefix = parsed.pathname.replace(/\/$/, "");
  const path = resolveWealthOsInvoicePath(process.env, invoicePath);
  return `${parsed.origin}${prefix}${path}`;
}

/** Unidad EUR (WealthOs) → céntimos enteros solo para el ledger local. */
export function eurToCents(amount) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    throw new Error("Importe WealthOs no numérico (fail-closed)");
  }
  return Math.round(amount * 100);
}

/**
 * Cuerpo 1:1 con `KortInvoiceImpactRequestBody` de WealthOs.
 * No deriva IVA: `grossAmount` es el bruto declarado o la base en euros si solo hay céntimos.
 */
export function toWealthOsInvoiceRequest(invoice, profile) {
  const invoiceId = String(invoice.invoiceId ?? invoice.documentSourceId ?? "").trim();
  if (!invoiceId) throw new Error("invoiceId / documentSourceId obligatorio");

  let grossAmount = invoice.grossAmount;
  if (grossAmount == null && Number.isInteger(invoice.baseImposableCents)) {
    grossAmount = invoice.baseImposableCents / 100;
  }
  if (typeof grossAmount !== "number" || !Number.isFinite(grossAmount) || grossAmount <= 0) {
    throw new Error("grossAmount debe ser un número positivo (EUR)");
  }

  const direction = invoice.direction === "issued" ? "issued" : "received";
  let vatRate = invoice.vatRate;
  if (vatRate == null && Number.isInteger(invoice.vatRateBps)) {
    vatRate = invoice.vatRateBps / 10000;
  }
  if (vatRate == null) vatRate = 0.21;

  let deductibleIrpfPercent = invoice.deductibleIrpfPercent;
  if (deductibleIrpfPercent == null) {
    deductibleIrpfPercent = invoice.deductible === false ? 0 : 100;
  }

  const body = {
    invoice: {
      invoiceId,
      direction,
      grossAmount,
      vatRate,
      deductibleIrpfPercent,
      isSyntheticFixture: invoice.isSyntheticFixture !== false
    }
  };
  if (profile && typeof profile === "object") {
    body.profile = profile;
  }
  return body;
}

/**
 * Normaliza `KortInvoiceImpactResult` (sourceId, explanation, deltas, trace[]).
 * engineVersion es opcional en el contrato publicado.
 */
export function validateWealthOsImpactPayload(body, requestInvoice) {
  if (!body || typeof body !== "object") {
    throw new Error("Respuesta WealthOs vacía o no es objeto");
  }
  const sourceId = String(body.sourceId ?? "").trim();
  if (!sourceId) throw new Error("WealthOs debe devolver sourceId");
  const invoiceId = String(body.invoiceId ?? requestInvoice?.documentSourceId ?? "").trim();
  if (!invoiceId) throw new Error("WealthOs debe devolver invoiceId");
  if (!sourceId.includes(invoiceId) && sourceId !== invoiceId) {
    throw new Error("sourceId WealthOs no corresponde a invoiceId (fail-closed)");
  }
  const deltas = body.deltas;
  if (!deltas || typeof deltas !== "object" || typeof deltas.liquidityMonthly !== "number") {
    throw new Error("WealthOs debe devolver deltas.liquidityMonthly");
  }
  if (!Array.isArray(body.trace) || body.trace.length === 0) {
    throw new Error("WealthOs debe devolver trace[]");
  }
  const explanation = String(body.explanation ?? "").trim();
  const engineVersion = String(body.engineVersion ?? "wealthos-kort-invoice-impact").trim();

  const liquidityCents = eurToCents(deltas.liquidityMonthly);
  const expenseCents = eurToCents(
    typeof deltas.expensesRecognizedMonthly === "number" ? deltas.expensesRecognizedMonthly : 0
  );
  const vatCents = eurToCents(typeof deltas.vatNetMonthly === "number" ? deltas.vatNetMonthly : 0);
  const irpfCents = eurToCents(
    typeof deltas.irpfReserveMonthly === "number" ? deltas.irpfReserveMonthly : 0
  );
  const grossCents = eurToCents(
    typeof requestInvoice?.grossAmount === "number"
      ? requestInvoice.grossAmount
      : requestInvoice?.baseImposableCents
        ? requestInvoice.baseImposableCents / 100
        : 0
  );
  const monthKey = String(requestInvoice?.date ?? new Date().toISOString()).slice(0, 7);
  const deductible = requestInvoice?.deductible !== false && (requestInvoice?.deductibleIrpfPercent ?? 100) > 0;
  const vatRate =
    typeof requestInvoice?.vatRate === "number"
      ? requestInvoice.vatRate
      : Number.isInteger(requestInvoice?.vatRateBps)
        ? requestInvoice.vatRateBps / 10000
        : 0.21;

  const impact = {
    schema: "kortia-invoice-impact-v1",
    engine: `wealthos:${engineVersion}`,
    delegatedFrom: "wealthos",
    monthKey,
    invoice: requestInvoice,
    deltas,
    trace: body.trace,
    wealthOsExplanation: explanation,
    expenses: {
      deductibleExpenseCents: deductible ? Math.abs(expenseCents) : 0,
      nonDeductibleExpenseCents: deductible ? 0 : Math.abs(expenseCents),
      monthlyDeltaCents: Math.abs(expenseCents)
    },
    taxes: {
      vatSupportedCents: vatCents,
      vatRateBps: Math.round(vatRate * 10000),
      irpfRetentionCents: 0,
      estimatedIrpfImpactCents: irpfCents,
      marginalIrpfBps: 0
    },
    liquidity: {
      immediateNetCashDeltaCents: liquidityCents,
      netPaidCents: Math.abs(liquidityCents),
      grossCents
    },
    labels: {
      irpf: "wealthos_tax_core_engine",
      iva: "wealthos_tax_core_engine",
      liquidez: "wealthos_monthly_financial_truth"
    }
  };

  return {
    engineVersion,
    sourceId,
    invoiceId,
    explanation,
    deltas,
    trace: body.trace,
    impact
  };
}
