/**
 * Contrato HTTP loopback Kort → WealthOs (TaxCoreEngine / MonthlyFinancialTruth).
 * Kort no recalcula IVA/IRPF; solo valida entrada y persiste la respuesta determinista.
 */

export const WEALTHOS_INVOICE_PATH = "/kortia/invoice-impact";

export const WEALTHOS_REQUEST_SCHEMA = "wealthos-kort-invoice-request-v1";
export const WEALTHOS_RESPONSE_SCHEMA = "wealthos-kort-invoice-impact-v1";
export const KORT_LEDGER_IMPACT_SCHEMA = "kortia-invoice-impact-v1";

export const WEALTHOS_UNAVAILABLE = "WEALTHOS_UNAVAILABLE";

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

export function wealthOsInvoiceEndpoint(baseUrl) {
  const parsed = assertWealthOsLoopbackUrl(baseUrl);
  const path = parsed.pathname.replace(/\/$/, "");
  return `${parsed.origin}${path}${WEALTHOS_INVOICE_PATH}`;
}

function assertIntCents(name, value) {
  if (!Number.isInteger(value)) {
    throw new Error(`${name} debe ser entero en céntimos en respuesta WealthOs`);
  }
}

export function validateWealthOsImpactPayload(body) {
  if (!body || typeof body !== "object") {
    throw new Error("Respuesta WealthOs vacía o no es objeto");
  }
  if (body.schema !== WEALTHOS_RESPONSE_SCHEMA) {
    throw new Error(`Schema WealthOs inesperado: ${body.schema ?? "?"}`);
  }
  const engineVersion = String(body.engineVersion ?? "").trim();
  if (!engineVersion) {
    throw new Error("WealthOs debe devolver engineVersion");
  }
  const sourceId = String(body.sourceId ?? body.impact?.invoice?.documentSourceId ?? "").trim();
  if (!sourceId) {
    throw new Error("WealthOs debe devolver sourceId trazable");
  }
  const impact = body.impact;
  if (!impact || typeof impact !== "object") {
    throw new Error("WealthOs debe devolver impact");
  }
  if (impact.schema && impact.schema !== KORT_LEDGER_IMPACT_SCHEMA) {
    throw new Error(`impact.schema inesperado: ${impact.schema}`);
  }
  const expenses = impact.expenses;
  const taxes = impact.taxes;
  const liquidity = impact.liquidity;
  if (!expenses || !taxes || !liquidity) {
    throw new Error("impact incompleto (expenses/taxes/liquidity)");
  }
  for (const [key, val] of Object.entries(expenses)) {
    if (typeof val === "number") assertIntCents(`expenses.${key}`, val);
  }
  for (const [key, val] of Object.entries(taxes)) {
    if (typeof val === "number") assertIntCents(`taxes.${key}`, val);
  }
  for (const [key, val] of Object.entries(liquidity)) {
    if (typeof val === "number") assertIntCents(`liquidity.${key}`, val);
  }
  if (!impact.monthKey || typeof impact.monthKey !== "string") {
    throw new Error("impact.monthKey obligatorio");
  }
  if (!impact.invoice || typeof impact.invoice !== "object") {
    throw new Error("impact.invoice obligatorio");
  }
  return {
    engineVersion,
    sourceId,
    impact: {
      ...impact,
      schema: KORT_LEDGER_IMPACT_SCHEMA,
      engine: `wealthos:${engineVersion}`,
      delegatedFrom: "wealthos",
      labels: {
        irpf: "wealthos_tax_core_engine",
        iva: "wealthos_tax_core_engine",
        liquidez: "wealthos_monthly_financial_truth"
      }
    }
  };
}