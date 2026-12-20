/**
 * Contrato HTTP loopback Kort → WealthOs PR #131 (`3618ea06`).
 *
 * Transporte real (Vite `kortiaLoopbackPlugin.ts` / Tauri `kort_bridge.rs`):
 *   GET  /api/kort/health
 *   POST /api/kort/invoice-impact    cálculo de solo lectura
 *   POST /api/kort/invoice-register  registro autorizado
 * Escucha en 127.0.0.1:4319. Token Bearer efímero en el fichero de descubrimiento.
 * Kort no calcula IVA/IRPF: traduce unidades de entrada y persiste la respuesta.
 */

import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DEFAULT_WEALTHOS_HOST = "127.0.0.1";
export const DEFAULT_WEALTHOS_PORT = 4319;
export const DEFAULT_WEALTHOS_URL = `http://${DEFAULT_WEALTHOS_HOST}:${DEFAULT_WEALTHOS_PORT}`;

export const WEALTHOS_HEALTH_PATH = "/api/kort/health";
export const DEFAULT_WEALTHOS_INVOICE_PATH = "/api/kort/invoice-impact";
export const DEFAULT_WEALTHOS_REGISTER_PATH = "/api/kort/invoice-register";
export const WEALTHOS_DISCOVERY_FILENAME = "wealthos-kortia-bridge.json";
export const LUCIA_SYNTHETIC_PROFILE_ID = "kortia_lucia_synth_fixture_v1";
export const WEALTHOS_CONTRACT_ID = "kort-invoice-impact/v1";

export const WEALTHOS_UNAVAILABLE = "WEALTHOS_UNAVAILABLE";
export const WEALTHOS_UNAUTHORIZED = "WEALTHOS_UNAUTHORIZED";
export const WEALTHOS_FORBIDDEN = "WEALTHOS_FORBIDDEN";
export const WEALTHOS_INVOICE_CONFLICT = "WEALTHOS_INVOICE_CONFLICT";
export const WEALTHOS_BAD_REQUEST = "WEALTHOS_BAD_REQUEST";

/** @deprecated usar DEFAULT_WEALTHOS_INVOICE_PATH */
export const WEALTHOS_INVOICE_PATH = DEFAULT_WEALTHOS_INVOICE_PATH;

const INVOICE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function wealthOsError(message, code, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

export function httpStatusForWealthOsError(error) {
  switch (error?.code) {
    case WEALTHOS_UNAUTHORIZED:
      return 401;
    case WEALTHOS_FORBIDDEN:
      return 403;
    case WEALTHOS_INVOICE_CONFLICT:
    case "DUPLICATE_INVOICE":
      return 409;
    case WEALTHOS_BAD_REQUEST:
      return 400;
    case WEALTHOS_UNAVAILABLE:
      return 503;
    default:
      return error?.httpStatus && Number.isInteger(error.httpStatus) ? error.httpStatus : 500;
  }
}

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

export function resolveWealthOsRegisterPath(env = process.env, override) {
  const raw = String(override ?? env.KORT_WEALTHOS_REGISTER_PATH ?? DEFAULT_WEALTHOS_REGISTER_PATH).trim();
  if (!raw.startsWith("/") || raw.includes("..") || raw.includes("\\")) {
    throw new Error("KORT_WEALTHOS_REGISTER_PATH inválida (fail-closed)");
  }
  return raw;
}

export function wealthOsInvoiceEndpoint(baseUrl, invoicePath = DEFAULT_WEALTHOS_INVOICE_PATH) {
  const parsed = assertWealthOsLoopbackUrl(baseUrl);
  const prefix = parsed.pathname.replace(/\/$/, "");
  const pathName = resolveWealthOsInvoicePath(process.env, invoicePath);
  return `${parsed.origin}${prefix}${pathName}`;
}

export function wealthOsEndpoint(baseUrl, routePath) {
  const parsed = assertWealthOsLoopbackUrl(baseUrl);
  const prefix = parsed.pathname.replace(/\/$/, "");
  const pathName = String(routePath ?? "").trim();
  if (!pathName.startsWith("/") || pathName.includes("..") || pathName.includes("\\")) {
    throw new Error("Ruta WealthOs inválida (fail-closed)");
  }
  return `${parsed.origin}${prefix}${pathName}`;
}

export function defaultWealthOsDiscoveryPath(env = process.env) {
  const override = String(env.KORT_WEALTHOS_DISCOVERY ?? "").trim();
  if (override) return override;
  return path.join(os.tmpdir(), WEALTHOS_DISCOVERY_FILENAME);
}

/**
 * Lee `{ host, port, token, pid }` publicado por WealthOs. Fail-closed si el host no es loopback.
 * @returns {Promise<null | { host: string, port: number, token: string, url: string, pid?: number }>}
 */
export async function readWealthOsDiscovery(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    const host = String(parsed?.host ?? "").trim().toLowerCase();
    const port = Number(parsed?.port);
    const token = String(parsed?.token ?? "").trim();
    if (host !== "127.0.0.1" && host !== "localhost") return null;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    if (!token) return null;
    return {
      host: host === "localhost" ? "127.0.0.1" : host,
      port,
      token,
      url: `http://127.0.0.1:${port}`,
      pid: Number.isInteger(parsed?.pid) ? parsed.pid : undefined
    };
  } catch {
    return null;
  }
}

export function resolveWealthOsTokenFromEnv(env = process.env) {
  return String(env.KORT_WEALTHOS_TOKEN ?? env.KORTIA_BRIDGE_TOKEN ?? "").trim() || null;
}

/** Unidad EUR (WealthOs) → céntimos enteros solo para el ledger local. */
export function eurToCents(amount) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    throw new Error("Importe WealthOs no numérico (fail-closed)");
  }
  return Math.round(amount * 100);
}

export function invoiceVatRate(invoice) {
  if (typeof invoice?.vatRate === "number") return invoice.vatRate;
  if (Number.isInteger(invoice?.vatRateBps)) return invoice.vatRateBps / 10000;
  return 0.21;
}

/**
 * WealthOs trata `grossAmount` como total con IVA incluido.
 * Kort declara la base en `baseImposableCents`; se convierte a bruto.
 */
export function invoiceGrossAmountEur(invoice) {
  if (typeof invoice?.grossAmount === "number" && Number.isFinite(invoice.grossAmount)) {
    return invoice.grossAmount;
  }
  if (!Number.isInteger(invoice?.baseImposableCents) || invoice.baseImposableCents <= 0) {
    throw new Error("grossAmount debe ser un número positivo (EUR)");
  }
  const vatRate = invoiceVatRate(invoice);
  const grossCents = Math.round(invoice.baseImposableCents * (1 + vatRate));
  return grossCents / 100;
}

export function assertWealthOsInvoiceId(invoiceId) {
  const id = String(invoiceId ?? "").trim();
  if (!INVOICE_ID_RE.test(id)) {
    throw new Error("invoiceId debe cumplir [A-Za-z0-9._-]{1,64} (contrato WealthOs)");
  }
  return id;
}

/**
 * Cuerpo 1:1 con el puente WealthOs PR #131.
 * Campos cerrados: `{ invoice, profileId? }`. No se envía `profile` ni `Origin`.
 */
export function toWealthOsInvoiceRequest(invoice, profileId) {
  const invoiceId = assertWealthOsInvoiceId(invoice.invoiceId ?? invoice.documentSourceId);
  const grossAmount = invoiceGrossAmountEur(invoice);
  if (typeof grossAmount !== "number" || !Number.isFinite(grossAmount) || grossAmount <= 0 || grossAmount > 1_000_000) {
    throw new Error("grossAmount debe ser un número positivo (EUR)");
  }
  if (Math.abs(grossAmount * 100 - Math.round(grossAmount * 100)) > 1e-6) {
    throw new Error("grossAmount admite como máximo 2 decimales");
  }

  const direction = invoice.direction === "issued" ? "issued" : "received";
  const vatRate = invoiceVatRate(invoice);
  if (!(vatRate >= 0 && vatRate <= 0.3)) {
    throw new Error("vatRate fuera de rango WealthOs [0, 0.3]");
  }

  let deductibleIrpfPercent = invoice.deductibleIrpfPercent;
  if (deductibleIrpfPercent == null) {
    deductibleIrpfPercent = invoice.deductible === false ? 0 : 100;
  }

  const bodyInvoice = {
    invoiceId,
    direction,
    grossAmount,
    vatRate,
    deductibleIrpfPercent,
    isSyntheticFixture: true
  };
  if (typeof invoice.label === "string" && invoice.label.trim()) {
    bodyInvoice.label = invoice.label.trim().slice(0, 120);
  }
  if (invoice.isSyntheticFixture === false) {
    throw new Error("WealthOs fase 1 solo admite isSyntheticFixture: true");
  }

  const body = { invoice: bodyInvoice };
  const resolvedProfile = String(profileId ?? invoice.profileId ?? LUCIA_SYNTHETIC_PROFILE_ID).trim();
  if (resolvedProfile) body.profileId = resolvedProfile;
  return body;
}

function assertImpactShape(body, requestInvoice) {
  if (!body || typeof body !== "object") {
    throw new Error("Respuesta WealthOs vacía o no es objeto");
  }
  const sourceId = String(body.sourceId ?? "").trim();
  if (!sourceId) throw new Error("WealthOs debe devolver sourceId");
  const invoiceId = String(body.invoiceId ?? requestInvoice?.documentSourceId ?? requestInvoice?.invoiceId ?? "").trim();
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
  return { sourceId, invoiceId, deltas };
}

function toLocalImpact(body, requestInvoice, sourceId, invoiceId, deltas) {
  const explanation = String(body.explanation ?? "").trim();
  const engineVersion = String(body.engineVersion ?? body.contract ?? "wealthos-kort-invoice-impact").trim();
  const liquidityCents = eurToCents(deltas.liquidityMonthly);
  const expenseCents = eurToCents(
    typeof deltas.expensesRecognizedMonthly === "number" ? deltas.expensesRecognizedMonthly : 0
  );
  const vatCents = eurToCents(typeof deltas.vatNetMonthly === "number" ? deltas.vatNetMonthly : 0);
  const irpfCents = eurToCents(
    typeof deltas.irpfReserveMonthly === "number" ? deltas.irpfReserveMonthly : 0
  );
  const grossEur = invoiceGrossAmountEur(requestInvoice ?? {});
  const grossCents = eurToCents(grossEur);
  const monthKey = String(requestInvoice?.date ?? new Date().toISOString()).slice(0, 7);
  const deductible = requestInvoice?.deductible !== false && (requestInvoice?.deductibleIrpfPercent ?? 100) > 0;
  const vatRate = invoiceVatRate(requestInvoice);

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
    operation: body.operation ?? null,
    registration: body.registration ?? null,
    persisted: body.persisted ?? null,
    contract: body.contract ?? WEALTHOS_CONTRACT_ID,
    impact
  };
}

/**
 * Normaliza la respuesta de cálculo (`operation: "compute"`, `persisted: null`).
 */
export function validateWealthOsComputePayload(body, requestInvoice) {
  const { sourceId, invoiceId, deltas } = assertImpactShape(body, requestInvoice);
  if (body.operation && body.operation !== "compute") {
    throw new Error("WealthOs cálculo debe devolver operation=compute");
  }
  if (body.persisted != null) {
    throw new Error("WealthOs cálculo no debe persistir (persisted debe ser null)");
  }
  return toLocalImpact(body, requestInvoice, sourceId, invoiceId, deltas);
}

/**
 * Normaliza el recibo de registro (`created` | `idempotent_replay`).
 */
export function validateWealthOsRegisterPayload(body, requestInvoice) {
  const { sourceId, invoiceId, deltas } = assertImpactShape(body, requestInvoice);
  if (body.operation && body.operation !== "register") {
    throw new Error("WealthOs registro debe devolver operation=register");
  }
  const registration = String(body.registration ?? "").trim();
  if (registration !== "created" && registration !== "idempotent_replay") {
    throw new Error("WealthOs registro debe devolver registration created|idempotent_replay");
  }
  if (!body.persisted || typeof body.persisted !== "object") {
    throw new Error("WealthOs registro debe devolver persisted");
  }
  return toLocalImpact(body, requestInvoice, sourceId, invoiceId, deltas);
}

/**
 * Compatibilidad: acepta cálculo o registro según `operation`.
 * engineVersion es opcional en el contrato publicado.
 */
export function validateWealthOsImpactPayload(body, requestInvoice) {
  if (body?.operation === "register" || body?.registration === "created" || body?.registration === "idempotent_replay") {
    return validateWealthOsRegisterPayload(body, requestInvoice);
  }
  if (body?.operation === "compute") {
    return validateWealthOsComputePayload(body, requestInvoice);
  }
  const { sourceId, invoiceId, deltas } = assertImpactShape(body, requestInvoice);
  return toLocalImpact(body, requestInvoice, sourceId, invoiceId, deltas);
}

/** Contrato v2 realmente implementado en Kortia `integration/kortia-unified-v1`. */
export const KORTIA_V2_CONTRACT_ID = "kortia-economic-bridge/v2";
export const KORTIA_POSITION_PATH = "/api/kort/position-current";
export const KORTIA_CASHFLOW_PATH = "/api/kort/cashflow-monthly";
export const KORTIA_TAX_PREVIEW_PATH = "/api/kort/tax-preview";
export const KORTIA_CREATOR_PATH = "/api/kort/creator-evaluate";
export const KORTIA_SCENARIO_PATH = "/api/kort/scenario-simulate";
export const KORTIA_EVENTS_PATH = "/api/kort/events";
export const KORTIA_DOCUMENT_PATH = "/api/kort/document-propose";
export const KORTIA_CANCEL_PATH = "/api/kort/cancel";
export const KORTIA_REVOKE_PATH = "/api/kort/revoke";

export const KORTIA_UNAVAILABLE_FAIL_CLOSED = "KORTIA_UNAVAILABLE_FAIL_CLOSED";
export const KORTIA_OPERATION_CANCELLED = "KORTIA_OPERATION_CANCELLED";
export const KORTIA_NO_GO = "KORTIA_NO_GO";
export const KORTIA_TOKEN_REVOKED = "KORTIA_TOKEN_REVOKED";
export const KORTIA_DOCUMENT_QUARANTINED = "KORTIA_DOCUMENT_QUARANTINED";
export const KORTIA_INSUFFICIENT_DATA = "INSUFFICIENT_DATA";
export const KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2 = "KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2";
export const INSUFFICIENT_BRIDGE_CAPABILITY = "INSUFFICIENT_BRIDGE_CAPABILITY";

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function rejectV2(message) {
  throw new Error(message);
}

function assertV2Envelope(body, operation) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    rejectV2("Respuesta Kortia v2 vacía o no es objeto");
  }
  if (body.contract !== KORTIA_V2_CONTRACT_ID) {
    rejectV2("Contrato Kortia v2 ausente o distinto");
  }
  if (body.operation !== operation) {
    rejectV2(`Operación Kortia v2 inesperada (${String(body.operation ?? "")})`);
  }
  if (body.persisted !== null) {
    rejectV2("Kortia v2 no debe persistir en esta ruta");
  }
  if (body.usesLlm !== false) {
    rejectV2("Kortia v2 debe declarar usesLlm: false");
  }
  return body;
}

function finiteNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    rejectV2(`Kortia v2 debe devolver ${label} numérico`);
  }
  return value;
}

function aggregateObserved(value, label) {
  if (!value || typeof value !== "object") rejectV2(`Kortia v2 debe devolver ${label}`);
  return finiteNumber(value.observed, `${label}.observed`);
}

export function assertCashflowPeriod(period) {
  const value = String(period ?? "").trim();
  if (!PERIOD_RE.test(value)) {
    throw wealthOsError("period debe ser YYYY-MM (fail-closed)", "WEALTHOS_BAD_REQUEST", { httpStatus: 400 });
  }
  return value;
}

export function validatePositionCurrentPayload(body) {
  assertV2Envelope(body, "position_current");
  if (typeof body.engine !== "string" || !body.engine.trim()) rejectV2("position-current debe devolver engine");
  if (body.provenance !== "real_engine" && body.provenance !== "synthetic_fixture") {
    rejectV2("position-current debe devolver provenance real_engine|synthetic_fixture");
  }
  finiteNumber(body.netWorthEur, "netWorthEur");
  finiteNumber(body.availableLiquidityEur, "availableLiquidityEur");
  if (body.liquidityEqualsNetWorth !== false) {
    rejectV2("position-current debe separar liquidez y patrimonio");
  }
  return body;
}

export function validateCashflowMonthlyPayload(body, period) {
  assertV2Envelope(body, "cashflow_monthly");
  if (body.period !== period) rejectV2("cashflow-monthly devolvió un period distinto");
  if (typeof body.engine !== "string" || !body.engine.trim()) rejectV2("cashflow-monthly debe devolver engine");
  if (body.provenance !== "real_engine" && body.provenance !== "synthetic_fixture") {
    rejectV2("cashflow-monthly debe devolver provenance");
  }
  aggregateObserved(body.income, "income");
  aggregateObserved(body.transfersExcluded, "transfersExcluded");
  aggregateObserved(body.monthlyNetCashFlow, "monthlyNetCashFlow");
  return body;
}

export function validateTaxPreviewPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    rejectV2("tax-preview devolvió un cuerpo inválido");
  }
  if (body.contract !== KORTIA_V2_CONTRACT_ID || body.operation !== "tax_preview") {
    rejectV2("tax-preview no respeta el contrato v2");
  }
  if (body.persisted !== null || body.usesLlm !== false) {
    rejectV2("tax-preview debe ser cálculo de solo lectura sin LLM");
  }
  const coverage = String(body.coverageLevel ?? "");
  const decision = String(body.decision ?? "");
  const blocked =
    coverage === "unsupported" ||
    coverage === "insufficient_data" ||
    coverage === "review_required" ||
    decision === "NO_GO" ||
    body.result == null;
  if (blocked) {
    const err = wealthOsError(
      `Kortia tax-preview fail-closed (${coverage || "sin cobertura"} / ${decision || "sin decisión"}). No se inventan cifras.`,
      KORTIA_NO_GO,
      {
        httpStatus: 200,
        coverageLevel: coverage || null,
        decision: decision || null,
        missingData: Array.isArray(body.missingData) ? body.missingData : [],
        engineUsed: body.engineUsed ?? null,
        provenance: body.provenance ?? null
      }
    );
    throw err;
  }
  if (decision !== "GO" && decision !== "GO_LIMITED") {
    rejectV2("tax-preview debe devolver decision GO|GO_LIMITED cuando hay resultado");
  }
  if (typeof body.engineUsed !== "string" || !body.engineUsed.trim()) {
    rejectV2("tax-preview soportado debe devolver engineUsed");
  }
  if (!body.result || typeof body.result !== "object") rejectV2("tax-preview soportado debe devolver result");
  const resultado = body.result?.valores?.resultado;
  finiteNumber(resultado, "result.valores.resultado");
  return body;
}

export function validateCreatorEvaluatePayload(body) {
  if (!body || typeof body !== "object") rejectV2("creator-evaluate devolvió un cuerpo inválido");
  if (body.contract !== KORTIA_V2_CONTRACT_ID || body.operation !== "creator_evaluate") {
    rejectV2("creator-evaluate no respeta el contrato v2");
  }
  if (body.persisted !== null || body.usesLlm !== false) {
    rejectV2("creator-evaluate debe ser cálculo de solo lectura sin LLM");
  }
  if (body.incomplete === true) {
    throw wealthOsError(
      "Kortia creator-evaluate incompleto (fail-closed). No se inventan cifras profesionales.",
      KORTIA_NO_GO,
      { missingData: Array.isArray(body.missingData) ? body.missingData : [], engine: body.engine ?? null }
    );
  }
  if (body.engine !== "CreatorEconomyEngine") rejectV2("creator-evaluate debe devolver engine CreatorEconomyEngine");
  finiteNumber(body.grossInvoicedEur, "grossInvoicedEur");
  finiteNumber(body.netProfitBeforeTaxEur, "netProfitBeforeTaxEur");
  finiteNumber(body.cashCollectedEur, "cashCollectedEur");
  return body;
}

export function validateScenarioSimulatePayload(body) {
  assertV2Envelope(body, "scenario_simulate");
  if (body.mutatedRealState !== false) {
    rejectV2("scenario-simulate no puede mutar el estado real");
  }
  if (typeof body.engine !== "string" || !body.engine.trim()) rejectV2("scenario-simulate debe devolver engine");
  const state = body.state;
  if (!state || typeof state !== "object") rejectV2("scenario-simulate debe devolver state");
  if (state.status === "pendiente_informacion" || state.status === "bloqueado" || state.status === "desconocido") {
    throw wealthOsError(
      `Kortia scenario-simulate fail-closed (${state.status}). No se inventan cifras de simulación.`,
      KORTIA_NO_GO,
      { status: state.status, missingData: Array.isArray(state.missingData) ? state.missingData : [] }
    );
  }
  if (state.status !== "completo") rejectV2("scenario-simulate debe devolver state.status completo");
  if (!Array.isArray(state.figures)) rejectV2("scenario-simulate debe devolver state.figures");
  return body;
}

export function validateEventsPayload(body) {
  assertV2Envelope(body, "events");
  if (!ISO_DATE_RE.test(String(body.asOfDate ?? ""))) rejectV2("events debe devolver asOfDate YYYY-MM-DD");
  if (!Number.isInteger(body.count) || body.count < 0) rejectV2("events debe devolver count entero");
  if (!Array.isArray(body.events) || body.events.length !== body.count) {
    rejectV2("events debe devolver events[] coherente con count");
  }
  return body;
}

export function validateDocumentProposePayload(body) {
  assertV2Envelope(body, "document_propose");
  if (body.confirmed !== false) rejectV2("document-propose no puede confirmar por sí solo");
  if (body.requiresUserAuthority !== true) rejectV2("document-propose exige autoridad del usuario");
  if (!Array.isArray(body.permissionsGranted) || body.permissionsGranted.length !== 0) {
    rejectV2("document-propose no concede permisos");
  }
  if (body.trustLevel !== "untrusted_data") rejectV2("document-propose debe marcar untrusted_data");
  const proposal = body.proposal;
  if (!proposal || typeof proposal !== "object") rejectV2("document-propose debe devolver proposal");
  if (proposal.status === "QUARANTINED_INJECTION") {
    throw wealthOsError(
      "Kortia puso el documento en cuarentena por inyección (QUARANTINED_INJECTION). No queda confirmado.",
      KORTIA_DOCUMENT_QUARANTINED,
      {
        httpStatus: 200,
        status: "QUARANTINED_INJECTION",
        confirmed: false,
        proposal
      }
    );
  }
  if (proposal.status !== "PENDING_CONFIRMATION") {
    rejectV2("document-propose debe quedar en PENDING_CONFIRMATION");
  }
  return body;
}

export function validateCancelPayload(body) {
  if (!body || typeof body !== "object" || body.ok !== true || !Number.isInteger(body.cancelled)) {
    rejectV2("cancel debe devolver ok y cancelled");
  }
  return body;
}

export function validateRevokePayload(body) {
  if (!body || typeof body !== "object" || body.ok !== true || body.revoked !== true) {
    rejectV2("revoke debe devolver ok y revoked");
  }
  return body;
}

/** Contrato Bridge V3. Se acepta el id de herramientas y el id de puente. */
export const KORTIA_V3_CONTRACT_ID = "kortia-economic-tools/v3";
export const KORTIA_V3_BRIDGE_CONTRACT_ID = "kortia-economic-bridge/v3";
export const KORTIA_REAL_ESTATE_SUMMARY_PATH = "/api/kort/real-estate/summary";
export const KORTIA_REAL_ESTATE_SCENARIOS_PATH = "/api/kort/real-estate/scenarios";
export const KORTIA_REAL_ESTATE_DOSSIER_PATH = "/api/kort/real-estate/dossier";
export const KORTIA_PATRIMONY_EVOLUTION_PATH = "/api/kort/patrimony/evolution";
export const KORTIA_LIQUIDITY_BREAKDOWN_PATH = "/api/kort/liquidity/breakdown";

export const KORTIA_V3_PATHS = Object.freeze([
  KORTIA_REAL_ESTATE_SUMMARY_PATH,
  KORTIA_REAL_ESTATE_SCENARIOS_PATH,
  KORTIA_REAL_ESTATE_DOSSIER_PATH,
  KORTIA_PATRIMONY_EVOLUTION_PATH,
  KORTIA_LIQUIDITY_BREAKDOWN_PATH
]);

const V3_SCOPES = new Set([
  "common",
  "individual",
  "professional",
  "minor_protected",
  "consolidated_household",
  "property",
  "portfolio",
  "unattributed"
]);
const V3_EVIDENCE = new Set(["OBSERVED", "DERIVED", "ESTIMATED", "STALE", "INCOMPLETE", "UNKNOWN"]);
const V3_VALIDATION = new Set([
  "verified_engine",
  "estimated_labeled",
  "insufficient_data",
  "unsupported",
  "synthetic_fixture"
]);
const V3_CONTRACTS = new Set([KORTIA_V3_CONTRACT_ID, KORTIA_V3_BRIDGE_CONTRACT_ID]);

function rejectV3(message) {
  throw new Error(message);
}

export function healthIndicatesBridgeV3(health) {
  if (!health || typeof health !== "object") return false;
  if (V3_CONTRACTS.has(health.contractV3) || V3_CONTRACTS.has(health.contract)) return true;
  if (Number(health.bridgeVersion) >= 3) return true;
  const capabilities = health.capabilitiesV3 ?? health.capabilities;
  if (!Array.isArray(capabilities)) return false;
  return KORTIA_V3_PATHS.some((routePath) => capabilities.includes(routePath) || capabilities.includes(routePath.replace("/api/kort/", "")));
}

export function validateProvenancedFigureV3(figure, label = "figure") {
  if (!figure || typeof figure !== "object" || Array.isArray(figure)) {
    rejectV3(`${label} debe ser ProvenancedFigureV3`);
  }
  if (typeof figure.fieldId !== "string" || !figure.fieldId.trim()) rejectV3(`${label}.fieldId obligatorio`);
  if (typeof figure.source !== "string" || !figure.source.trim()) rejectV3(`${label}.source obligatorio`);
  if (!ISO_DATE_RE.test(String(figure.date ?? ""))) rejectV3(`${label}.date debe ser YYYY-MM-DD`);
  if (!/^[A-Z]{3}$/.test(String(figure.currency ?? ""))) rejectV3(`${label}.currency debe ser ISO-4217`);
  if (!V3_SCOPES.has(figure.scope)) rejectV3(`${label}.scope inválido`);
  if (!V3_EVIDENCE.has(figure.evidence)) rejectV3(`${label}.evidence inválido`);
  if (!V3_VALIDATION.has(figure.validationStatus)) rejectV3(`${label}.validationStatus inválido`);
  if (typeof figure.formatted !== "string" || !figure.formatted) rejectV3(`${label}.formatted obligatorio`);
  const unknown =
    figure.evidence === "UNKNOWN" ||
    figure.validationStatus === "unsupported" ||
    figure.validationStatus === "insufficient_data";
  if (unknown) {
    if (figure.value !== null) rejectV3(`${label}: UNKNOWN/unsupported exige value null, nunca 0 inventado`);
    if (figure.formatted !== "—") rejectV3(`${label}: value null debe formatearse como —`);
  } else if (figure.value !== null) {
    if (typeof figure.value !== "number" || !Number.isFinite(figure.value)) {
      rejectV3(`${label}.value debe ser número finito o null`);
    }
  } else if (figure.formatted !== "—") {
    rejectV3(`${label}: value null debe formatearse como —`);
  }
  return figure;
}

function assertV3Envelope(body, operation) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    rejectV3("Respuesta Kortia v3 vacía o no es objeto");
  }
  if (!V3_CONTRACTS.has(body.contract)) rejectV3("Contrato Kortia v3 ausente o distinto");
  if (body.operation !== operation) rejectV3(`Operación Kortia v3 inesperada (${String(body.operation ?? "")})`);
  if (body.persisted !== null) rejectV3("Kortia v3 no debe persistir en esta ruta");
  if (body.usesLlm !== false) rejectV3("Kortia v3 debe declarar usesLlm: false");
  if (!Array.isArray(body.figures) || body.figures.length === 0) rejectV3("Kortia v3 debe devolver figures[]");
  body.figures.forEach((figure, index) => validateProvenancedFigureV3(figure, `figures[${index}]`));
  return body;
}

export function validateRealEstateSummaryPayload(body) {
  return assertV3Envelope(body, "real_estate_summary");
}

export function validateRealEstateScenariosPayload(body) {
  const checked = assertV3Envelope(body, "real_estate_scenarios");
  if (checked.mutatedRealState !== false) rejectV3("real-estate/scenarios no puede mutar el estado real");
  return checked;
}

export function validateRealEstateDossierPayload(body) {
  return assertV3Envelope(body, "real_estate_dossier");
}

export function validatePatrimonyEvolutionPayload(body) {
  return assertV3Envelope(body, "patrimony_evolution");
}

export function validateLiquidityBreakdownPayload(body) {
  return assertV3Envelope(body, "liquidity_breakdown");
}
