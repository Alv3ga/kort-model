import {
  DEFAULT_WEALTHOS_INVOICE_PATH,
  DEFAULT_WEALTHOS_REGISTER_PATH,
  DEFAULT_WEALTHOS_URL,
  LUCIA_SYNTHETIC_PROFILE_ID,
  WEALTHOS_BAD_REQUEST,
  WEALTHOS_FORBIDDEN,
  WEALTHOS_HEALTH_PATH,
  WEALTHOS_INVOICE_CONFLICT,
  WEALTHOS_UNAUTHORIZED,
  WEALTHOS_UNAVAILABLE,
  KORTIA_CANCEL_PATH,
  KORTIA_CASHFLOW_PATH,
  KORTIA_CREATOR_PATH,
  KORTIA_DOCUMENT_PATH,
  KORTIA_EVENTS_PATH,
  KORTIA_DOCUMENT_QUARANTINED,
  KORTIA_NO_GO,
  KORTIA_OPERATION_CANCELLED,
  KORTIA_POSITION_PATH,
  KORTIA_REVOKE_PATH,
  KORTIA_SCENARIO_PATH,
  KORTIA_TAX_PREVIEW_PATH,
  KORTIA_TOKEN_REVOKED,
  KORTIA_UNAVAILABLE_FAIL_CLOSED,
  KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2,
  KORTIA_LIQUIDITY_BREAKDOWN_PATH,
  KORTIA_PATRIMONY_EVOLUTION_PATH,
  KORTIA_REAL_ESTATE_DOSSIER_PATH,
  KORTIA_REAL_ESTATE_SCENARIOS_PATH,
  KORTIA_REAL_ESTATE_SUMMARY_PATH,
  assertCashflowPeriod,
  defaultWealthOsDiscoveryPath,
  readWealthOsDiscovery,
  resolveWealthOsInvoicePath,
  resolveWealthOsRegisterPath,
  resolveWealthOsTokenFromEnv,
  toWealthOsInvoiceRequest,
  validateCancelPayload,
  validateCashflowMonthlyPayload,
  validateCreatorEvaluatePayload,
  validateDocumentProposePayload,
  validateEventsPayload,
  validatePositionCurrentPayload,
  validateRevokePayload,
  validateScenarioSimulatePayload,
  validateLiquidityBreakdownPayload,
  validatePatrimonyEvolutionPayload,
  validateRealEstateDossierPayload,
  validateRealEstateScenariosPayload,
  validateRealEstateSummaryPayload,
  validateTaxPreviewPayload,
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
    const revoked = remote === "token_revoked";
    return wealthOsError(
      revoked
        ? "Kortia revocó el token local (401 token_revoked)."
        : "WealthOs rechazó el token local (401 invalid_token).",
      revoked ? KORTIA_TOKEN_REVOKED : WEALTHOS_UNAUTHORIZED,
      {
        httpStatus: 401,
        remoteError: remote || "invalid_token"
      }
    );
  }
  if (status === 499) {
    return wealthOsError("Kortia canceló la operación en vuelo (499 operation_cancelled).", KORTIA_OPERATION_CANCELLED, {
      httpStatus: 499,
      remoteError: remote || "operation_cancelled"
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
 * Cálculo y registro van a rutas distintas. URL y token se redescubren en
 * cada petición: fichero `%TEMP%/wealthos-kortia-bridge.json` y, si hace
 * falta, `127.0.0.1:4319`. `wealthOsUrl: ""` desactiva el puente (fail-closed).
 */
export function createWealthOsFinanceClient(options = {}) {
  const env = options.env ?? process.env;
  const explicitOff = options.wealthOsUrl === "" || options.baseUrl === "";
  const configuredUrl = explicitOff ? "" : String(options.wealthOsUrl ?? options.baseUrl ?? "").trim();
  const invoicePath = resolveWealthOsInvoicePath(env, options.invoicePath ?? DEFAULT_WEALTHOS_INVOICE_PATH);
  const registerPath = resolveWealthOsRegisterPath(env, options.registerPath ?? DEFAULT_WEALTHOS_REGISTER_PATH);
  const discoveryPath = options.discoveryPath ?? defaultWealthOsDiscoveryPath(env);
  const staticToken = String(options.credential ?? options.token ?? resolveWealthOsTokenFromEnv(env) ?? "").trim() || null;
  const profileId = options.profileId ?? options.profile?.id ?? LUCIA_SYNTHETIC_PROFILE_ID;
  const fetchImpl = options.fetchImpl ?? fetch;
  const allowDefaultLoopback = options.allowDefaultLoopback !== false;
  const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 15_000;
  let lastResolvedUrl = configuredUrl || String(options.initialUrl ?? "").trim() || null;
  let activeRequestId = null;

  function unavailable(message) {
    throw wealthOsError(
      message ??
        "WealthOs no está accesible: configure KORT_WEALTHOS_URL o abra WealthOs (fichero de descubrimiento) (fail-closed).",
      WEALTHOS_UNAVAILABLE
    );
  }

  async function resolveTarget() {
    if (explicitOff) unavailable();
    const connection = await resolveWealthOsConnection({
      wealthOsUrl: configuredUrl || undefined,
      credential: staticToken,
      token: staticToken,
      env,
      discoveryPath
    });
    let baseUrl = connection.url;
    let token = staticToken || connection.token || null;
    if (!baseUrl && allowDefaultLoopback) {
      baseUrl = DEFAULT_WEALTHOS_URL;
    }
    if (!baseUrl) unavailable();
    if (connection.url) lastResolvedUrl = connection.url;
    return { baseUrl, token, discovered: connection.discovered };
  }

  function markReachable(baseUrl) {
    lastResolvedUrl = baseUrl;
  }

  function requestHeaders(token) {
    const headers = {
      "content-type": "application/json",
      accept: "application/json"
    };
    if (token) headers.authorization = `Bearer ${token}`;
    return headers;
  }

  function requestSignal(signal) {
    const timeout = AbortSignal.timeout(timeoutMs);
    if (!signal) return timeout;
    if (typeof AbortSignal.any === "function") return AbortSignal.any([timeout, signal]);
    return signal;
  }

  function failClosedNetwork(cause, v2) {
    const aborted = cause?.name === "AbortError" || cause?.name === "TimeoutError";
    const code = v2 ? KORTIA_UNAVAILABLE_FAIL_CLOSED : WEALTHOS_UNAVAILABLE;
    throw wealthOsError(
      aborted
        ? "Kortia no respondió a tiempo o la operación se detuvo (fail-closed)."
        : `WealthOs no está accesible: ${cause?.message ?? "red"}`,
      code,
      { cause }
    );
  }

  async function postJson(routePath, requestBody, requestOptions = {}) {
    const { baseUrl, token } = await resolveTarget();
    const endpoint = wealthOsEndpoint(baseUrl, routePath);
    const v2 = requestOptions.v2 === true;
    const v3 = requestOptions.v3 === true;
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: requestHeaders(token),
        body: JSON.stringify(requestBody ?? {}),
        signal: requestSignal(requestOptions.signal)
      });
    } catch (cause) {
      failClosedNetwork(cause, v2 || v3);
    }
    const body = await readJsonSafe(response);
    if (!response.ok) {
      const mapped = mapHttpFailure(response.status, body);
      if (v3 && response.status === 404) {
        throw wealthOsError(
          "Kortia V2 no expone esta capacidad de Bridge V3 (404). No se inventan cifras.",
          KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2,
          { httpStatus: 404, remoteError: mapped.remoteError ?? "not_found" }
        );
      }
      if ((v2 || v3) && mapped.code === WEALTHOS_UNAVAILABLE) mapped.code = KORTIA_UNAVAILABLE_FAIL_CLOSED;
      throw mapped;
    }
    if (!body || typeof body !== "object") {
      throw wealthOsError(
        "WealthOs devolvió JSON inválido (fail-closed).",
        v2 ? KORTIA_UNAVAILABLE_FAIL_CLOSED : WEALTHOS_UNAVAILABLE
      );
    }
    markReachable(baseUrl);
    return { body, endpoint, status: response.status };
  }

  async function getJson(routePath, requestOptions = {}) {
    const { baseUrl, token } = await resolveTarget();
    const endpoint = wealthOsEndpoint(baseUrl, routePath);
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: "GET",
        headers: {
          accept: "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {})
        },
        signal: requestSignal(requestOptions.signal)
      });
    } catch (cause) {
      failClosedNetwork(cause, true);
    }
    const body = await readJsonSafe(response);
    if (!response.ok) {
      const mapped = mapHttpFailure(response.status, body);
      if (mapped.code === WEALTHOS_UNAVAILABLE) mapped.code = KORTIA_UNAVAILABLE_FAIL_CLOSED;
      throw mapped;
    }
    if (!body || typeof body !== "object") {
      throw wealthOsError("Kortia devolvió JSON inválido (fail-closed).", KORTIA_UNAVAILABLE_FAIL_CLOSED);
    }
    markReachable(baseUrl);
    return { body, endpoint, status: response.status };
  }

  function validateOrFail(validator) {
    try {
      return validator();
    } catch (error) {
      if (
        error?.code === KORTIA_NO_GO ||
        error?.code === KORTIA_DOCUMENT_QUARANTINED ||
        error?.code === KORTIA_OPERATION_CANCELLED ||
        error?.code === KORTIA_TOKEN_REVOKED
      ) {
        throw error;
      }
      throw wealthOsError(`Respuesta Kortia rechazada: ${error.message}`, KORTIA_UNAVAILABLE_FAIL_CLOSED);
    }
  }

  async function translate(invoice) {
    const normalized = validateInvoiceInput(invoice);
    const requestBody = toWealthOsInvoiceRequest(normalized, profileId);
    return { normalized, requestBody };
  }

  function endpointFor(routePath) {
    const baseUrl = lastResolvedUrl || configuredUrl;
    if (!baseUrl) return null;
    return wealthOsEndpoint(baseUrl, routePath);
  }

  return {
    get configured() {
      return !explicitOff && Boolean(lastResolvedUrl || configuredUrl);
    },
    get endpoint() {
      return endpointFor(registerPath);
    },
    get previewEndpoint() {
      return endpointFor(invoicePath);
    },
    get registerEndpoint() {
      return endpointFor(registerPath);
    },
    invoicePath,
    registerPath,
    discoveryPath,
    resolveTarget,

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
      markReachable(baseUrl);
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
    },

    async positionCurrent(payload = {}, requestOptions = {}) {
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_POSITION_PATH, payload ?? {}, { ...requestOptions, v2: true });
      return validateOrFail(() => validatePositionCurrentPayload(body));
    },

    async cashflowMonthly(payload = {}, requestOptions = {}) {
      const period = assertCashflowPeriod(payload?.period);
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(
        KORTIA_CASHFLOW_PATH,
        { ...payload, period },
        { ...requestOptions, v2: true }
      );
      return validateOrFail(() => validateCashflowMonthlyPayload(body, period));
    },

    async taxPreview(payload = {}, requestOptions = {}) {
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_TAX_PREVIEW_PATH, payload ?? {}, { ...requestOptions, v2: true });
      return validateOrFail(() => validateTaxPreviewPayload(body));
    },

    async creatorEvaluate(payload = {}, requestOptions = {}) {
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_CREATOR_PATH, payload ?? {}, { ...requestOptions, v2: true });
      return validateOrFail(() => validateCreatorEvaluatePayload(body));
    },

    async scenarioSimulate(payload = {}, requestOptions = {}) {
      if (payload?.commitToRealState === true || payload?.persist === true) {
        throw wealthOsError(
          "La simulación no puede mutar el estado real (fail-closed).",
          WEALTHOS_FORBIDDEN,
          { httpStatus: 403, remoteError: "simulation_cannot_mutate_reality" }
        );
      }
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_SCENARIO_PATH, payload ?? {}, { ...requestOptions, v2: true });
      return validateOrFail(() => validateScenarioSimulatePayload(body));
    },

    async documentPropose(payload = {}, requestOptions = {}) {
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_DOCUMENT_PATH, payload ?? {}, { ...requestOptions, v2: true });
      return validateOrFail(() => validateDocumentProposePayload(body));
    },

    async events(query = {}, requestOptions = {}) {
      const asOfDate = String(query?.asOfDate ?? "").trim();
      const suffix = asOfDate ? `?asOfDate=${encodeURIComponent(asOfDate)}` : "";
      const { body } = await getJson(`${KORTIA_EVENTS_PATH}${suffix}`, requestOptions);
      return validateOrFail(() => validateEventsPayload(body));
    },

    async cancel(requestId = activeRequestId, requestOptions = {}) {
      const body = requestId ? { requestId } : {};
      const result = await postJson(KORTIA_CANCEL_PATH, body, { ...requestOptions, v2: true });
      return validateOrFail(() => validateCancelPayload(result.body));
    },

    async revoke(requestOptions = {}) {
      const result = await postJson(KORTIA_REVOKE_PATH, {}, { ...requestOptions, v2: true });
      return validateOrFail(() => validateRevokePayload(result.body));
    },

    async realEstateSummary(payload = {}, requestOptions = {}) {
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_REAL_ESTATE_SUMMARY_PATH, payload ?? {}, { ...requestOptions, v3: true });
      return validateOrFail(() => validateRealEstateSummaryPayload(body));
    },

    async realEstateScenarios(payload = {}, requestOptions = {}) {
      if (payload?.commitToRealState === true || payload?.persist === true) {
        throw wealthOsError(
          "La simulación inmobiliaria no puede mutar el estado real (fail-closed).",
          WEALTHOS_FORBIDDEN,
          { httpStatus: 403, remoteError: "simulation_cannot_mutate_reality" }
        );
      }
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_REAL_ESTATE_SCENARIOS_PATH, payload ?? {}, { ...requestOptions, v3: true });
      return validateOrFail(() => validateRealEstateScenariosPayload(body));
    },

    async realEstateDossier(payload = {}, requestOptions = {}) {
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_REAL_ESTATE_DOSSIER_PATH, payload ?? {}, { ...requestOptions, v3: true });
      return validateOrFail(() => validateRealEstateDossierPayload(body));
    },

    async patrimonyEvolution(payload = {}, requestOptions = {}) {
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_PATRIMONY_EVOLUTION_PATH, payload ?? {}, { ...requestOptions, v3: true });
      return validateOrFail(() => validatePatrimonyEvolutionPayload(body));
    },

    async liquidityBreakdown(payload = {}, requestOptions = {}) {
      activeRequestId = requestOptions.requestId ?? null;
      const { body } = await postJson(KORTIA_LIQUIDITY_BREAKDOWN_PATH, payload ?? {}, { ...requestOptions, v3: true });
      return validateOrFail(() => validateLiquidityBreakdownPayload(body));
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
