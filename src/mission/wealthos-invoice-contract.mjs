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
