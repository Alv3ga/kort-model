import {
  DEFAULT_WEALTHOS_INVOICE_PATH,
  DEFAULT_WEALTHOS_REGISTER_PATH,
  LUCIA_SYNTHETIC_PROFILE_ID,
  WEALTHOS_BAD_REQUEST,
  WEALTHOS_FORBIDDEN,
  WEALTHOS_HEALTH_PATH,
  WEALTHOS_INVOICE_CONFLICT,
  WEALTHOS_UNAUTHORIZED,
  WEALTHOS_UNAVAILABLE,
  defaultWealthOsDiscoveryPath,
  readWealthOsDiscovery,
  resolveWealthOsInvoicePath,
  resolveWealthOsRegisterPath,
  resolveWealthOsTokenFromEnv,
  toWealthOsInvoiceRequest,
  validateWealthOsComputePayload,
  validateWealthOsRegisterPayload,
  wealthOsEndpoint,
  wealthOsError
} from "./wealthos-invoice-contract.mjs";
import { validateInvoiceInput } from "./invoice-input.mjs";

async function readJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function mapHttpFailure(status, body) {
  const remote = body && typeof body === "object" ? String(body.error ?? "") : "";
  if (status === 401) {
    return wealthOsError("WealthOs rechazó el token local (401 invalid_token).", WEALTHOS_UNAUTHORIZED, {
      httpStatus: 401,
      remoteError: remote || "invalid_token"
    });
  }
  if (status === 403) {
    return wealthOsError(
      `WealthOs rechazó la petición (403 ${remote || "forbidden"}).`,
      WEALTHOS_FORBIDDEN,
      { httpStatus: 403, remoteError: remote || "forbidden" }
    );
  }
  if (status === 409) {
    return wealthOsError(
      `WealthOs: duplicado conflictivo de factura (${remote || "invoice_conflict"}).`,
      WEALTHOS_INVOICE_CONFLICT,
      {
        httpStatus: 409,
        remoteError: remote || "invoice_conflict",
        invoiceId: body?.invoiceId ?? null,
        conflictFields: Array.isArray(body?.conflictFields) ? body.conflictFields : []
      }
    );
  }
  if (status === 400 || status === 413 || status === 415) {
    return wealthOsError(
      `WealthOs rechazó el payload (${status} ${remote || "bad_request"}).`,
      WEALTHOS_BAD_REQUEST,
      { httpStatus: status, remoteError: remote || "bad_request" }
    );
  }
  if (status === 503) {
    return wealthOsError(
      "WealthOs no está conectado (503 wealthos_app_not_connected).",
      WEALTHOS_UNAVAILABLE,
      { httpStatus: 503, remoteError: remote || "wealthos_app_not_connected" }
    );
  }
  return wealthOsError(
    `WealthOs respondió ${status}; no se inventan cifras fiscales (fail-closed).`,
    WEALTHOS_UNAVAILABLE,
    { httpStatus: status, remoteError: remote || null, retrySafe: body?.retrySafe === true }
  );
}

/**
 * Cliente HTTP hacia el puente loopback real de WealthOs (PR #131).
 * Cálculo y registro van a rutas distintas. El token Bearer se relee del
 * fichero de descubrimiento en cada petición (token efímero).
 */
export function createWealthOsFinanceClient(options = {}) {
  const env = options.env ?? process.env;
  const configuredUrl = String(options.wealthOsUrl ?? options.baseUrl ?? "").trim();
  const invoicePath = resolveWealthOsInvoicePath(env, options.invoicePath ?? DEFAULT_WEALTHOS_INVOICE_PATH);
  const registerPath = resolveWealthOsRegisterPath(env, options.registerPath ?? DEFAULT_WEALTHOS_REGISTER_PATH);
  const discoveryPath = options.discoveryPath ?? defaultWealthOsDiscoveryPath(env);
  const staticToken = String(options.credential ?? options.token ?? resolveWealthOsTokenFromEnv(env) ?? "").trim() || null;
  const profileId = options.profileId ?? options.profile?.id ?? LUCIA_SYNTHETIC_PROFILE_ID;
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!configuredUrl) {
    const unavailable = () => {
      throw wealthOsError(
        "WealthOs no está accesible: configure KORT_WEALTHOS_URL o abra WealthOs (fichero de descubrimiento) (fail-closed).",
        WEALTHOS_UNAVAILABLE
      );
    };
    return {
      configured: false,
      invoicePath,
      registerPath,
      async health() {
        unavailable();
      },
      async previewInvoiceImpact() {
        unavailable();
      },
      async registerInvoice() {
        unavailable();
      },
      async delegateInvoiceImpact() {
        unavailable();
      }
    };
  }

  async function resolveTarget() {
    const discovered = await readWealthOsDiscovery(discoveryPath);
    const baseUrl = configuredUrl;
    const token = staticToken || discovered?.token || null;
    return { baseUrl, token, discovered };
  }

  function requestHeaders(token) {
    const headers = {
      "content-type": "application/json",
      accept: "application/json"
    };
    if (token) headers.authorization = `Bearer ${token}`;
    return headers;
  }

  async function postJson(routePath, requestBody) {
    const { baseUrl, token } = await resolveTarget();
    const endpoint = wealthOsEndpoint(baseUrl, routePath);
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: requestHeaders(token),
        body: JSON.stringify(requestBody)
      });
    } catch (cause) {
      throw wealthOsError(`WealthOs no está accesible: ${cause?.message ?? "red"}`, WEALTHOS_UNAVAILABLE, {
        cause
      });
    }
    const body = await readJsonSafe(response);
    if (!response.ok) {
      throw mapHttpFailure(response.status, body);
    }
    if (!body || typeof body !== "object") {
      throw wealthOsError("WealthOs devolvió JSON inválido (fail-closed).", WEALTHOS_UNAVAILABLE);
    }
    return { body, endpoint, status: response.status };
  }

  async function translate(invoice) {
    const normalized = validateInvoiceInput(invoice);
    const requestBody = toWealthOsInvoiceRequest(normalized, profileId);
    return { normalized, requestBody };
  }

  const previewEndpoint = wealthOsEndpoint(configuredUrl, invoicePath);
  const registerEndpoint = wealthOsEndpoint(configuredUrl, registerPath);

  return {
    configured: true,
    endpoint: registerEndpoint,
    previewEndpoint,
    registerEndpoint,
    invoicePath,
    registerPath,
    discoveryPath,

    async health() {
      const { baseUrl } = await resolveTarget();
      const endpoint = wealthOsEndpoint(baseUrl, WEALTHOS_HEALTH_PATH);
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: "GET",
          headers: { accept: "application/json" }
        });
      } catch (cause) {
        throw wealthOsError(`WealthOs no está accesible: ${cause?.message ?? "red"}`, WEALTHOS_UNAVAILABLE, {
          cause
        });
      }
      const body = await readJsonSafe(response);
      if (!response.ok) throw mapHttpFailure(response.status, body);
      return body;
    },

    async previewInvoiceImpact(invoice) {
      const { normalized, requestBody } = await translate(invoice);
      const { body } = await postJson(invoicePath, requestBody);
      try {
        return validateWealthOsComputePayload(body, {
          ...normalized,
          grossAmount: requestBody.invoice.grossAmount,
          vatRate: requestBody.invoice.vatRate,
          direction: requestBody.invoice.direction,
          deductibleIrpfPercent: requestBody.invoice.deductibleIrpfPercent,
          invoiceId: requestBody.invoice.invoiceId
        });
      } catch (parseError) {
        throw wealthOsError(`Respuesta WealthOs rechazada: ${parseError.message}`, WEALTHOS_UNAVAILABLE);
      }
    },

    async registerInvoice(invoice) {
      const { normalized, requestBody } = await translate(invoice);
      const { body } = await postJson(registerPath, requestBody);
      try {
        return validateWealthOsRegisterPayload(body, {
          ...normalized,
          grossAmount: requestBody.invoice.grossAmount,
          vatRate: requestBody.invoice.vatRate,
          direction: requestBody.invoice.direction,
          deductibleIrpfPercent: requestBody.invoice.deductibleIrpfPercent,
          invoiceId: requestBody.invoice.invoiceId
        });
      } catch (parseError) {
        throw wealthOsError(`Respuesta WealthOs rechazada: ${parseError.message}`, WEALTHOS_UNAVAILABLE);
      }
    },

    async delegateInvoiceImpact(invoice) {
      return this.registerInvoice(invoice);
    }
  };
}

export function resolveWealthOsUrlFromEnv(env = process.env) {
  return String(env.KORT_WEALTHOS_URL ?? "").trim() || null;
}

export async function resolveWealthOsConnection(options = {}) {
  const env = options.env ?? process.env;
  if (options.wealthOsUrl === "") {
    return { url: "", token: null, discovered: null };
  }
  const explicit = String(options.wealthOsUrl ?? options.baseUrl ?? "").trim();
  if (explicit) {
    const discovered = await readWealthOsDiscovery(options.discoveryPath ?? defaultWealthOsDiscoveryPath(env));
    return {
      url: explicit,
      token: String(options.credential ?? options.token ?? resolveWealthOsTokenFromEnv(env) ?? discovered?.token ?? "").trim() || null,
      discovered
    };
  }
  const fromEnv = resolveWealthOsUrlFromEnv(env);
  const discovered = await readWealthOsDiscovery(options.discoveryPath ?? defaultWealthOsDiscoveryPath(env));
  if (fromEnv) {
    return {
      url: fromEnv,
      token: String(options.credential ?? resolveWealthOsTokenFromEnv(env) ?? discovered?.token ?? "").trim() || null,
      discovered
    };
  }
  if (discovered) {
    return { url: discovered.url, token: discovered.token, discovered };
  }
  return { url: null, token: null, discovered: null };
}
