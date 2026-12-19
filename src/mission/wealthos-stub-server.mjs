/**
 * Doble de contrato del puente loopback WealthOs PR #131.
 * No calcula fiscalidad: replica rutas, token, Origin, códigos y la separación
 * cálculo (solo lectura) / registro (idempotente por invoiceId).
 * En Acer la prueba física apunta al puente vivo en 127.0.0.1:4319.
 */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  DEFAULT_WEALTHOS_INVOICE_PATH,
  DEFAULT_WEALTHOS_REGISTER_PATH,
  LUCIA_SYNTHETIC_PROFILE_ID,
  WEALTHOS_CONTRACT_ID,
  WEALTHOS_HEALTH_PATH
} from "./wealthos-invoice-contract.mjs";

export const STUB_ENGINE_VERSION = "wealthos-stub-contract-v1";

const INVOICE_KEYS = new Set([
  "invoiceId",
  "direction",
  "grossAmount",
  "vatRate",
  "deductibleIrpfPercent",
  "deductibleVatPercent",
  "label",
  "isSyntheticFixture"
]);
const BODY_KEYS = new Set(["profileId", "invoice"]);

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function validateInvoice(invoice) {
  if (!invoice || typeof invoice !== "object" || Array.isArray(invoice)) {
    return { ok: false, error: "invoice_not_object" };
  }
  for (const key of Object.keys(invoice)) {
    if (!INVOICE_KEYS.has(key)) return { ok: false, error: `unknown_field:${key}` };
  }
  if (typeof invoice.invoiceId !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(invoice.invoiceId)) {
    return { ok: false, error: "invalid_invoiceId" };
  }
  if (invoice.direction !== "issued" && invoice.direction !== "received") {
    return { ok: false, error: "invalid_direction" };
  }
  if (typeof invoice.grossAmount !== "number" || !Number.isFinite(invoice.grossAmount) || invoice.grossAmount <= 0) {
    return { ok: false, error: "invalid_grossAmount" };
  }
  if (invoice.isSyntheticFixture !== undefined && invoice.isSyntheticFixture !== true) {
    return { ok: false, error: "synthetic_fixture_only_phase1" };
  }
  return { ok: true, invoice };
}

function fingerprint(invoice) {
  return JSON.stringify({
    direction: invoice.direction,
    grossAmount: invoice.grossAmount,
    vatRate: invoice.vatRate ?? 0.21,
    deductibleIrpfPercent: invoice.deductibleIrpfPercent ?? 100,
    label: invoice.label ?? null
  });
}

/**
 * Respuesta con la forma de `computeKortInvoiceImpact` / `registerKortInvoice`.
 * Cifras = eco del bruto declarado (no se calcula IVA ni IRPF aquí).
 */
export function stubCanonicalInvoiceImpact(invoice, extras = {}) {
  const invoiceId = String(invoice?.invoiceId ?? "").trim();
  const grossAmount = Number(invoice?.grossAmount);
  if (!invoiceId || !Number.isFinite(grossAmount) || grossAmount <= 0) {
    throw new Error("invalid_invoice");
  }
  if (invoice.direction !== "issued" && invoice.direction !== "received") {
    throw new Error("invalid_invoice");
  }
  const liquidityMonthly = invoice.direction === "issued" ? grossAmount : -grossAmount;
  const operation = extras.operation ?? "compute";
  const registration =
    extras.registration ?? (operation === "register" ? "created" : "not_registered");
  return {
    contract: WEALTHOS_CONTRACT_ID,
    sourceId: `kort-invoice-impact:${invoiceId}`,
    invoiceSourceId: `kort-invoice:${invoiceId}`,
    invoiceId,
    explanation: `Factura ${invoiceId} (${invoice.direction}): bruto ${grossAmount.toFixed(2)} €. Cifras de doble de contrato WealthOs; no LLM.`,
    deltas: {
      liquidityMonthly,
      expensesRecognizedMonthly: invoice.direction === "received" ? grossAmount : 0,
      vatNetMonthly: 0,
      irpfReserveMonthly: 0,
      retaReserveMonthly: 0
    },
    trace: [
      {
        sourceId: "engine:MonthlyFinancialTruth",
        engine: "wealthos-stub",
        detail: `fixture contrato PR #131 · ${invoiceId}`
      }
    ],
    engineVersion: STUB_ENGINE_VERSION,
    isSyntheticFixture: true,
    usesLlm: false,
    operation,
    registration,
    persisted:
      operation === "register"
        ? {
            table: "kortiaLivingProfiles",
            profileId: extras.profileId ?? LUCIA_SYNTHETIC_PROFILE_ID,
            invoiceRef: extras.invoiceRef ?? 1
          }
        : null,
    idempotentReplay: registration === "idempotent_replay"
  };
}

export async function startWealthOsStubServer(options = {}) {
  const host = options.host ?? "127.0.0.1";
  const invoicePath = options.invoicePath ?? DEFAULT_WEALTHOS_INVOICE_PATH;
  const registerPath = options.registerPath ?? DEFAULT_WEALTHOS_REGISTER_PATH;
  const token = options.token ?? randomBytes(32).toString("hex");
  const registered = new Map();
  let appConnected = options.appConnected !== false;
  let invoiceRef = 0;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (req.headers.origin) {
      send(res, 403, { error: "browser_origin_rejected" });
      return;
    }
    if (req.method === "GET" && url.pathname === WEALTHOS_HEALTH_PATH) {
      send(res, 200, { ok: true, contract: WEALTHOS_CONTRACT_ID, appConnected });
      return;
    }
    const op =
      url.pathname === invoicePath ? "compute" : url.pathname === registerPath ? "register" : null;
    if (!op || req.method !== "POST") {
      send(res, 404, { error: "not_found" });
      return;
    }
    if (req.headers.authorization !== `Bearer ${token}`) {
      send(res, 401, { error: "invalid_token" });
      return;
    }
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
      send(res, 415, { error: "json_only" });
      return;
    }
    if (!appConnected) {
      send(res, 503, { error: "wealthos_app_not_connected" });
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let payload;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      send(res, 400, { error: "invalid_json" });
      return;
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      send(res, 400, { error: "body_not_object" });
      return;
    }
    for (const key of Object.keys(payload)) {
      if (!BODY_KEYS.has(key)) {
        send(res, 400, { error: `unknown_field:${key}` });
        return;
      }
    }
    const profileId = payload.profileId ?? LUCIA_SYNTHETIC_PROFILE_ID;
    if (profileId !== LUCIA_SYNTHETIC_PROFILE_ID) {
      send(res, 403, { error: "profile_not_allowed", profileId: String(profileId) });
      return;
    }
    const valid = validateInvoice(payload.invoice);
    if (!valid.ok) {
      send(res, 400, { error: valid.error });
      return;
    }
    const invoice = valid.invoice;
    const existing = registered.get(invoice.invoiceId) ?? null;
    if (op === "compute") {
      const registration = !existing
        ? "not_registered"
        : existing.fingerprint === fingerprint(invoice)
          ? "registered_identical"
          : "registered_conflict";
      send(res, 200, stubCanonicalInvoiceImpact(invoice, { operation: "compute", registration, profileId }));
      return;
    }
    if (existing && existing.fingerprint !== fingerprint(invoice)) {
      send(res, 409, {
        error: "invoice_conflict",
        invoiceId: invoice.invoiceId,
        conflictFields: ["grossCents"],
        message: `La factura ${invoice.invoiceId} ya está registrada con otros datos.`
      });
      return;
    }
    if (existing) {
      send(
        res,
        200,
        stubCanonicalInvoiceImpact(invoice, {
          operation: "register",
          registration: "idempotent_replay",
          profileId,
          invoiceRef: existing.invoiceRef
        })
      );
      return;
    }
    invoiceRef += 1;
    registered.set(invoice.invoiceId, { fingerprint: fingerprint(invoice), invoice, invoiceRef });
    send(
      res,
      200,
      stubCanonicalInvoiceImpact(invoice, {
        operation: "register",
        registration: "created",
        profileId,
        invoiceRef
      })
    );
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const { port } = server.address();
  const baseUrl = `http://${host}:${port}`;

  return {
    baseUrl,
    token,
    endpoint: `${baseUrl}${registerPath}`,
    previewEndpoint: `${baseUrl}${invoicePath}`,
    registerEndpoint: `${baseUrl}${registerPath}`,
    setAppConnected(value) {
      appConnected = Boolean(value);
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}
