import {
  WEALTHOS_REQUEST_SCHEMA,
  WEALTHOS_UNAVAILABLE,
  validateWealthOsImpactPayload,
  wealthOsInvoiceEndpoint
} from "./wealthos-invoice-contract.mjs";
import { validateInvoiceInput } from "./invoice-input.mjs";

/**
 * Cliente HTTP hacia el puente determinista de WealthOs (solo loopback).
 */
export function createWealthOsFinanceClient(options = {}) {
  const baseUrl = String(options.wealthOsUrl ?? options.baseUrl ?? "").trim();
  if (!baseUrl) {
    return {
      configured: false,
      async delegateInvoiceImpact() {
        const err = new Error(
          "WealthOs no está accesible: configure KORT_WEALTHOS_URL en loopback (fail-closed)."
        );
        err.code = WEALTHOS_UNAVAILABLE;
        throw err;
      }
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = wealthOsInvoiceEndpoint(baseUrl);
  const headers = {
    "content-type": "application/json",
    accept: "application/json"
  };
  if (options.credential) {
    headers.authorization = `Bearer ${options.credential}`;
  }

  return {
    configured: true,
    endpoint,

    async delegateInvoiceImpact(invoice) {
      const normalized = validateInvoiceInput(invoice);
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            schema: WEALTHOS_REQUEST_SCHEMA,
            invoice: normalized
          })
        });
      } catch (cause) {
        const err = new Error(`WealthOs no está accesible: ${cause?.message ?? "red"}`);
        err.code = WEALTHOS_UNAVAILABLE;
        err.cause = cause;
        throw err;
      }
      if (!response.ok) {
        const err = new Error(
          `WealthOs respondió ${response.status}; no se inventan cifras fiscales (fail-closed).`
        );
        err.code = WEALTHOS_UNAVAILABLE;
        err.httpStatus = response.status;
        throw err;
      }
      let body;
      try {
        body = await response.json();
      } catch {
        const err = new Error("WealthOs devolvió JSON inválido (fail-closed).");
        err.code = WEALTHOS_UNAVAILABLE;
        throw err;
      }
      try {
        return validateWealthOsImpactPayload(body);
      } catch (parseError) {
        const err = new Error(`Respuesta WealthOs rechazada: ${parseError.message}`);
        err.code = WEALTHOS_UNAVAILABLE;
        throw err;
      }
    }
  };
}

export function resolveWealthOsUrlFromEnv(env = process.env) {
  return String(env.KORT_WEALTHOS_URL ?? "").trim() || null;
}