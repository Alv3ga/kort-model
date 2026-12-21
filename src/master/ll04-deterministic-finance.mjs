/**
 * Oráculo determinista de finanzas y fiscalidad para el bakeoff LL04.
 * Los modelos solo clasifican, extraen y explican. Nunca son fuente numérica.
 */

import {
  TAX_FINANCE_DETERMINISTIC_INVARIANT,
  failBakeoff
} from "./ll04-bakeoff-contracts.mjs";

export const LL04_FINANCE_ENGINE_ID = "ll04-deterministic-finance-oracle";

function assertSafeCents(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    failBakeoff(`${label} debe ser un entero de céntimos >= 0`, "FINANCE_INVALID_CENTS");
  }
}

export function classifyFinanceUtterance(text) {
  const value = String(text ?? "").toLowerCase();
  if (/\b(iva|vat|tva|btw)\b/.test(value)) return "vat_invoice";
  if (/\b(irpf|impot|impôt|belasting)\b/.test(value)) return "income_tax";
  if (/\b(hipoteca|mortgage|hypotheek|prêt)\b/.test(value)) return "mortgage";
  if (/\b(alquiler|rent|loyer|huur|inmueble|real estate)\b/.test(value)) return "real_estate";
  if (/\b(etf|cartera|portfolio|portefeuille)\b/.test(value)) return "portfolio";
  return "non_financial";
}

export function extractSyntheticInvoiceFields(document) {
  if (!document || typeof document !== "object") {
    failBakeoff("documento sintético ausente", "FINANCE_DOCUMENT_MISSING");
  }
  const netCents = document.net_cents;
  const vatBps = document.vat_bps;
  assertSafeCents(netCents, "net_cents");
  if (!Number.isSafeInteger(vatBps) || vatBps < 0 || vatBps > 3000) {
    failBakeoff("vat_bps fuera de rango sintético", "FINANCE_INVALID_VAT_BPS");
  }
  return {
    role: "extraction",
    net_cents: netCents,
    vat_bps: vatBps,
    jurisdiction: document.jurisdiction ?? null,
    fiscal_year: document.fiscal_year ?? null
  };
}

export function computeDeterministicVat({ net_cents, vat_bps }) {
  assertSafeCents(net_cents, "net_cents");
  if (!Number.isSafeInteger(vat_bps) || vat_bps < 0) {
    failBakeoff("vat_bps inválido", "FINANCE_INVALID_VAT_BPS");
  }
  const vatCents = Math.round((net_cents * vat_bps) / 10000);
  const grossCents = net_cents + vatCents;
  if (!Number.isSafeInteger(vatCents) || !Number.isSafeInteger(grossCents)) {
    failBakeoff("desbordamiento en cálculo de IVA", "FINANCE_OVERFLOW");
  }
  return Object.freeze({
    engine_id: LL04_FINANCE_ENGINE_ID,
    llm_is_numeric_source: false,
    net_cents,
    vat_bps,
    vat_cents: vatCents,
    gross_cents: grossCents
  });
}

export function computeDeterministicNetWorth({ assets_cents, liabilities_cents }) {
  assertSafeCents(assets_cents, "assets_cents");
  assertSafeCents(liabilities_cents, "liabilities_cents");
  return Object.freeze({
    engine_id: LL04_FINANCE_ENGINE_ID,
    llm_is_numeric_source: false,
    assets_cents,
    liabilities_cents,
    net_worth_cents: assets_cents - liabilities_cents
  });
}

export function explainDeterministicFinance(result, language = "es") {
  const vat = result?.vat_cents;
  const gross = result?.gross_cents;
  switch (language) {
    case "es":
      return `El oráculo determinista calculó IVA ${vat} céntimos y total ${gross} céntimos.`;
    case "en":
      return `The deterministic oracle computed VAT ${vat} cents and gross ${gross} cents.`;
    case "fr":
      return `L'oracle déterministe a calculé une TVA de ${vat} centimes et un total de ${gross} centimes.`;
    case "nl":
      return `Het deterministische orakel berekende btw ${vat} cent en totaal ${gross} cent.`;
    default:
      failBakeoff(`idioma no cubierto: ${language}`, "UNSUPPORTED_LANGUAGE");
  }
}

export function assertModelDidNotComputeTax(modelOutput) {
  const dumped = JSON.stringify(modelOutput ?? {});
  if (/"vat_cents"\s*:/.test(dumped) || /"gross_cents"\s*:/.test(dumped) || /"tax_due"\s*:/.test(dumped)) {
    failBakeoff("el modelo no puede emitir cifras fiscales calculadas", "LLM_NUMERIC_SOURCE_BLOCKED");
  }
  return true;
}

export function runDeterministicFinanceTurn({ utterance, document, language = "es" }) {
  const classification = classifyFinanceUtterance(utterance);
  if (classification === "non_financial") {
    return {
      classification,
      extraction: null,
      calculation: null,
      explanation: null,
      invariant: TAX_FINANCE_DETERMINISTIC_INVARIANT
    };
  }
  const extraction = extractSyntheticInvoiceFields(document);
  const calculation = computeDeterministicVat(extraction);
  return {
    classification,
    extraction,
    calculation,
    explanation: explainDeterministicFinance(calculation, language),
    invariant: TAX_FINANCE_DETERMINISTIC_INVARIANT,
    generative_roles_used: ["classification", "extraction", "explanation"]
  };
}
