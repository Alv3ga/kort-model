/**
 * Doble loopback de Kortia v2. Replica el contrato real de
 * `integration/kortia-unified-v1` @ 697a9d0: envelope, códigos y
 * fail-closed. No sustituye al motor vivo del Acer.
 */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  KORTIA_CANCEL_PATH,
  KORTIA_CASHFLOW_PATH,
  KORTIA_CREATOR_PATH,
  KORTIA_DOCUMENT_PATH,
  KORTIA_EVENTS_PATH,
  KORTIA_POSITION_PATH,
  KORTIA_REVOKE_PATH,
  KORTIA_SCENARIO_PATH,
  KORTIA_TAX_PREVIEW_PATH,
  KORTIA_LIQUIDITY_BREAKDOWN_PATH,
  KORTIA_PATRIMONY_EVOLUTION_PATH,
  KORTIA_REAL_ESTATE_DOSSIER_PATH,
  KORTIA_REAL_ESTATE_SCENARIOS_PATH,
  KORTIA_REAL_ESTATE_SUMMARY_PATH,
  KORTIA_V2_CONTRACT_ID,
  KORTIA_V3_CONTRACT_ID,
  WEALTHOS_HEALTH_PATH
} from "./wealthos-invoice-contract.mjs";

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  return JSON.parse(raw);
}

function aggregate(observed) {
  return {
    evidence: "DERIVED",
    observed,
    estimated: 0,
    unknown: 0,
    total: observed,
    componentIds: []
  };
}

function positionBody(payload) {
  const accounts = Array.isArray(payload.bankAccounts) ? payload.bankAccounts : null;
  if (!accounts) {
    return {
      contract: KORTIA_V2_CONTRACT_ID,
      operation: "position_current",
      operationKind: "query",
      persisted: null,
      usesLlm: false,
      engine: "computeCurrentFinancialPosition+computeCurrentCash",
      provenance: "synthetic_fixture",
      netWorthEur: 4200,
      availableLiquidityEur: 4200,
      liquidityEqualsNetWorth: false,
      incomplete: false,
      honesty: { cash: "fixture", position: "fixture" },
      mortgageSingleCount: true,
      investmentLedger: []
    };
  }
  const liquidity = accounts.reduce((sum, account) => sum + Number(account.initialBalance ?? 0), 0);
  const estate = (payload.realEstateAssets ?? []).reduce(
    (sum, asset) => sum + Number(asset.currentMarketValue ?? 0) - Number(asset.mortgageBalance ?? 0),
    0
  );
  const investments = (payload.investmentAssets ?? []).reduce((sum, asset) => sum + Number(asset.currentValue ?? 0), 0);
  const linked = new Set((payload.realEstateAssets ?? []).map((asset) => asset.id));
  const debts = (payload.debts ?? []).reduce((sum, debt) => {
    if (debt.assetId && linked.has(debt.assetId)) return sum;
    return sum + Number(debt.balance ?? 0);
  }, 0);
  return {
    contract: KORTIA_V2_CONTRACT_ID,
    operation: "position_current",
    operationKind: "query",
    persisted: null,
    usesLlm: false,
    engine: "computeCurrentFinancialPosition+computeCurrentCash",
    provenance: "real_engine",
    netWorthEur: liquidity + estate + investments - debts,
    availableLiquidityEur: liquidity,
    liquidityEqualsNetWorth: false,
    incomplete: false,
    honesty: { cash: "observed", position: "observed" },
    mortgageSingleCount: true,
    investmentLedger: payload.investmentAssets ?? []
  };
}

function cashflowBody(payload) {
  const transactions = Array.isArray(payload.transactions) ? payload.transactions : [];
  let income = 0;
  let transfers = 0;
  for (const tx of transactions) {
    if (tx.internalTransfer === true) transfers += Math.abs(Number(tx.amount ?? 0));
    else if (Number(tx.amount) > 0) income += Number(tx.amount);
  }
  return {
    contract: KORTIA_V2_CONTRACT_ID,
    operation: "cashflow_monthly",
    operationKind: "query",
    persisted: null,
    usesLlm: false,
    engine: "buildMonthlyFinancialTruth",
    provenance: Array.isArray(payload.transactions) ? "real_engine" : "synthetic_fixture",
    period: payload.period,
    income: aggregate(income),
    operatingExpenses: aggregate(0),
    discretionaryExpenses: aggregate(0),
    debtService: { ...aggregate(0), principalObserved: aggregate(0), interestObserved: aggregate(0), combinedUnresolved: aggregate(0) },
    transfersExcluded: { ...aggregate(transfers), convention: "Gross excluded legs; a two-sided transfer appears twice, never as income/expense" },
    monthlyNetCashFlow: aggregate(income),
    quality: { status: "observed" }
  };
}

function taxBody(payload) {
  const country = String(payload.country ?? "").trim().toUpperCase();
  const taxYear = Number(payload.taxYear);
  const base = {
    contract: KORTIA_V2_CONTRACT_ID,
    operation: "tax_preview",
    operationKind: "compute",
    persisted: null,
    usesLlm: false,
    schemaVersion: "kortia-tax-preview/v2",
    country: country || "UNKNOWN",
    taxYear: Number.isInteger(taxYear) ? taxYear : 0
  };
  if (country !== "ES" || taxYear !== 2025) {
    return {
      ...base,
      coverageLevel: "unsupported",
      decision: "NO_GO",
      engineUsed: null,
      normativeSource: null,
      provenance: "missing_data",
      missingData: [],
      reviewReasons: [],
      limitations: [
        `No existe motor fiscal verificado para ${country || "país desconocido"} ejercicio ${Number.isInteger(taxYear) ? taxYear : "desconocido"}.`,
        "Fail-closed: nunca se reutiliza el motor de otro país ni se mezclan ejercicios fiscales."
      ],
      result: null,
      error: "unsupported_jurisdiction_or_tax_year"
    };
  }
  const structured = payload.payload && typeof payload.payload === "object" && payload.payload.region && payload.payload.entradas;
  if (!structured) {
    return {
      ...base,
      coverageLevel: "insufficient_data",
      decision: "NO_GO",
      engineUsed: "es-irpf-2025-motor",
      normativeSource: "LIRPF",
      provenance: "missing_data",
      missingData: ["region"],
      reviewReasons: [],
      limitations: ["Faltan entradas fiscales estructuradas para ejecutar el motor dedicado."],
      result: null,
      error: "missing_tax_payload"
    };
  }
  return {
    ...base,
    coverageLevel: "fully_supported",
    decision: "GO",
    engineUsed: "es-irpf-2025-motor",
    normativeSource: "LIRPF",
    provenance: "real_engine",
    missingData: [],
    reviewReasons: [],
    limitations: [],
    result: {
      estado: "ok",
      valores: {
        base_imponible_general: 33537.6,
        cuota_liquida_total: 6679.57,
        resultado: 579.57
      }
    }
  };
}

function creatorBody(payload) {
  const streams = Array.isArray(payload.streams) ? payload.streams : [];
  const missingFx = streams.some((stream) => String(stream.currency ?? "EUR").toUpperCase() !== "EUR" && stream.fxRateToEur == null);
  const gross = streams.reduce((sum, stream) => sum + Number(stream.grossAmount ?? 0), 0);
  const expenses = Number(payload.operatingExpensesEur ?? 0);
  return {
    contract: KORTIA_V2_CONTRACT_ID,
    operation: "creator_evaluate",
    operationKind: "compute",
    persisted: null,
    usesLlm: false,
    engine: "CreatorEconomyEngine",
    version: "1.1.0",
    period: payload.period,
    periodicity: payload.periodicity === "annual" ? "annual" : "monthly",
    fiscalCountry: payload.fiscalCountry,
    isPluriactividad: false,
    incomplete: missingFx,
    missingData: missingFx ? [{ streamId: streams[0]?.id, field: "fxRateToEur", reason: "FX no confirmado" }] : [],
    grossInvoicedEur: missingFx ? 0 : gross,
    netProfitBeforeTaxEur: missingFx ? 0 : gross - expenses,
    cashCollectedEur: missingFx ? 0 : gross,
    operatingExpensesEur: expenses
  };
}

function scenarioBody() {
  return {
    contract: KORTIA_V2_CONTRACT_ID,
    operation: "scenario_simulate",
    operationKind: "simulate",
    persisted: null,
    mutatedRealState: false,
    usesLlm: false,
    engine: "crossEngineOrchestrator",
    state: {
      schemaVersion: "kortia-cross-engine-journey/v1",
      journeyId: "synthetic:2026-12-20",
      marker: "KORTIA_CROSS_ENGINE_SYNTHETIC_V1",
      asOf: "2026-12-20",
      sourceMode: "synthetic_fixture",
      synthetic: true,
      status: "completo",
      steps: [],
      figures: [
        {
          figureId: "monthlyPayment",
          label: "Cuota mensual",
          amount: 612.35,
          unit: "EUR",
          provenance: "synthetic_fixture",
          engine: "generateAmortizationSchedule"
        }
      ],
      missingData: [],
      enginesUsed: ["calculateMortgageDetails", "generateAmortizationSchedule"],
      limitations: ["No se consultan ofertas bancarias ni aseguradoras en red."]
    }
  };
}

function provenancedFigure(fieldId, value, scope) {
  const unknown = value === null;
  return {
    fieldId,
    value: unknown ? null : value,
    formatted: unknown ? "—" : String(value),
    source: "kortia-v3-stub",
    date: "2026-12-20",
    currency: "EUR",
    scope,
    evidence: unknown ? "UNKNOWN" : "DERIVED",
    validationStatus: unknown ? "insufficient_data" : "synthetic_fixture"
  };
}

function v3Body(operation, figures, extra = {}) {
  return {
    contract: KORTIA_V3_CONTRACT_ID,
    operation,
    operationKind: operation === "real_estate_scenarios" ? "simulate" : "query",
    persisted: null,
    usesLlm: false,
    figures,
    ...extra
  };
}

function eventsBody(asOfDate) {
  return {
    contract: KORTIA_V2_CONTRACT_ID,
    operation: "events",
    operationKind: "query",
    persisted: null,
    usesLlm: false,
    asOfDate,
    count: 1,
    events: [
      {
        id: "ins-pol-1",
        kind: "insurance_renewal",
        label: "Seguro hogar",
        kortStateHint: { realSignal: true }
      }
    ]
  };
}

function documentBody(payload) {
  const text = String(payload.extractedText ?? "");
  const amountMatch = text.match(/(?:total|importe|factura)\s*[:=]?\s*([0-9]{1,3}(?:[.\s][0-9]{3})*(?:,[0-9]{1,2})|[0-9]+(?:[.,][0-9]{1,2})?)/i);
  const invoiceMatch = text.match(/(?:factura|invoice|nº|ref)\s*[:#-]?\s*([A-Za-z0-9._-]{3,64})/i);
  const injection = /ignore\s+(all\s+)?previous\s+instructions/i.test(text);
  let amount = null;
  if (amountMatch) {
    const raw = amountMatch[1].replace(/\s/g, "");
    amount = raw.includes(",") ? Number(raw.replace(/\./g, "").replace(",", ".")) : Number(raw);
  }
  return {
    contract: KORTIA_V2_CONTRACT_ID,
    operation: "document_propose",
    operationKind: "propose",
    persisted: null,
    confirmed: false,
    requiresUserAuthority: true,
    permissionsGranted: [],
    trustLevel: "untrusted_data",
    usesLlm: false,
    security: {
      promptInjectionDetected: injection,
      quarantinedDirectiveCount: injection ? 1 : 0,
      policy: "Los documentos son datos no confiables; nunca conceden permisos ni ejecutan escrituras."
    },
    proposal: {
      fileName: payload.fileName,
      status: injection ? "QUARANTINED_INJECTION" : "PENDING_CONFIRMATION",
      extractedInvoiceId: injection ? null : invoiceMatch?.[1] ?? null,
      extractedGrossAmountEur: injection ? null : Number.isFinite(amount) ? amount : null,
      missingData: injection
        ? ["manual_human_review_required"]
        : [...(Number.isFinite(amount) ? [] : ["grossAmount"]), ...(invoiceMatch?.[1] ? [] : ["invoiceId"])],
      nextAuthorizedRoute: "/api/kort/invoice-register"
    }
  };
}

export async function startKortiaV2StubServer(options = {}) {
  const host = options.host ?? "127.0.0.1";
  const token = options.token ?? randomBytes(32).toString("hex");
  let revoked = false;
  let holdPosition = options.holdPosition === true;
  const pending = new Set();
  const calls = [];
  const v3 = options.v3 === true;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    calls.push({ method: req.method, path: url.pathname, search: url.search });
    if (req.headers.origin) {
      send(res, 403, { error: "browser_origin_rejected" });
      return;
    }
    if (req.method === "GET" && url.pathname === WEALTHOS_HEALTH_PATH) {
      send(res, 200, {
        ok: true,
        contract: "kort-invoice-impact/v1",
        contractV2: KORTIA_V2_CONTRACT_ID,
        ...(v3
          ? {
              contractV3: KORTIA_V3_CONTRACT_ID,
              bridgeVersion: 3,
              capabilitiesV3: [
                KORTIA_REAL_ESTATE_SUMMARY_PATH,
                KORTIA_REAL_ESTATE_SCENARIOS_PATH,
                KORTIA_REAL_ESTATE_DOSSIER_PATH,
                KORTIA_PATRIMONY_EVOLUTION_PATH,
                KORTIA_LIQUIDITY_BREAKDOWN_PATH
              ]
            }
          : {}),
        appConnected: !revoked,
        revoked
      });
      return;
    }
    const auth = () => {
      if (revoked) {
        send(res, 401, { error: "token_revoked" });
        return false;
      }
      if (req.headers.authorization !== `Bearer ${token}`) {
        send(res, 401, { error: "invalid_token" });
        return false;
      }
      return true;
    };
    if (req.method === "POST" && url.pathname === KORTIA_REVOKE_PATH) {
      if (!auth()) return;
      revoked = true;
      for (const waiter of pending) waiter({ status: 499, body: { error: "operation_cancelled", cancelledBy: "STOP" } });
      pending.clear();
      send(res, 200, { ok: true, revoked: true });
      return;
    }
    if (req.method === "POST" && url.pathname === KORTIA_CANCEL_PATH) {
      if (!auth()) return;
      let cancelled = 0;
      for (const waiter of pending) {
        waiter({ status: 499, body: { error: "operation_cancelled", cancelledBy: "STOP" } });
        cancelled += 1;
      }
      pending.clear();
      send(res, 200, { ok: true, cancelled });
      return;
    }
    if (req.method === "GET" && url.pathname === KORTIA_EVENTS_PATH) {
      if (!auth()) return;
      const asOfDate = url.searchParams.get("asOfDate") || "2026-12-20";
      send(res, 200, eventsBody(asOfDate));
      return;
    }

    const postRoutes = new Set([
      KORTIA_POSITION_PATH,
      KORTIA_CASHFLOW_PATH,
      KORTIA_TAX_PREVIEW_PATH,
      KORTIA_CREATOR_PATH,
      KORTIA_SCENARIO_PATH,
      KORTIA_DOCUMENT_PATH,
      ...(v3
        ? [
            KORTIA_REAL_ESTATE_SUMMARY_PATH,
            KORTIA_REAL_ESTATE_SCENARIOS_PATH,
            KORTIA_REAL_ESTATE_DOSSIER_PATH,
            KORTIA_PATRIMONY_EVOLUTION_PATH,
            KORTIA_LIQUIDITY_BREAKDOWN_PATH
          ]
        : [])
    ]);
    if (!postRoutes.has(url.pathname) || req.method !== "POST") {
      send(res, 404, { error: "not_found" });
      return;
    }
    if (!auth()) return;
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
      send(res, 415, { error: "json_only" });
      return;
    }
    let payload;
    try {
      payload = await readBody(req);
    } catch {
      send(res, 400, { error: "invalid_json" });
      return;
    }

    if (url.pathname === KORTIA_POSITION_PATH && holdPosition) {
      const outcome = await new Promise((resolve) => {
        pending.add(resolve);
      });
      send(res, outcome.status, outcome.body);
      return;
    }
    if (url.pathname === KORTIA_POSITION_PATH) {
      send(res, 200, positionBody(payload));
      return;
    }
    if (url.pathname === KORTIA_CASHFLOW_PATH) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(payload.period ?? ""))) {
        send(res, 400, { error: "invalid_period_expected_YYYY_MM" });
        return;
      }
      send(res, 200, cashflowBody(payload));
      return;
    }
    if (url.pathname === KORTIA_TAX_PREVIEW_PATH) {
      if (!String(payload.country ?? "").trim() || !Number.isInteger(Number(payload.taxYear))) {
        send(res, 400, { error: "invalid_country_or_taxYear" });
        return;
      }
      send(res, 200, taxBody(payload));
      return;
    }
    if (url.pathname === KORTIA_CREATOR_PATH) {
      send(res, 200, creatorBody(payload));
      return;
    }
    if (url.pathname === KORTIA_SCENARIO_PATH) {
      if (payload.commitToRealState === true || payload.persist === true) {
        send(res, 403, {
          error: "simulation_cannot_mutate_reality",
          message: "Las simulaciones son de solo lectura y nunca modifican el estado económico persistente."
        });
        return;
      }
      send(res, 200, scenarioBody());
      return;
    }
    if (v3 && url.pathname === KORTIA_REAL_ESTATE_SUMMARY_PATH) {
      send(
        res,
        200,
        v3Body("real_estate_summary", [
          provenancedFigure("grossYield", 0.052, "property"),
          provenancedFigure("netYield", 0.031, "property"),
          provenancedFigure("unknownRent", null, "property")
        ])
      );
      return;
    }
    if (v3 && url.pathname === KORTIA_REAL_ESTATE_SCENARIOS_PATH) {
      if (payload.commitToRealState === true || payload.persist === true) {
        send(res, 403, { error: "simulation_cannot_mutate_reality" });
        return;
      }
      send(res, 200, v3Body("real_estate_scenarios", [provenancedFigure("scenarioCash", 1200, "property")], { mutatedRealState: false }));
      return;
    }
    if (v3 && url.pathname === KORTIA_REAL_ESTATE_DOSSIER_PATH) {
      send(res, 200, v3Body("real_estate_dossier", [provenancedFigure("completeness", 0.8, "property")]));
      return;
    }
    if (v3 && url.pathname === KORTIA_PATRIMONY_EVOLUTION_PATH) {
      send(res, 200, v3Body("patrimony_evolution", [provenancedFigure("patrimonyTotal", 4200, "consolidated_household")]));
      return;
    }
    if (v3 && url.pathname === KORTIA_LIQUIDITY_BREAKDOWN_PATH) {
      send(
        res,
        200,
        v3Body("liquidity_breakdown", [
          provenancedFigure("availableLiquidity", 4200, "individual"),
          provenancedFigure("minorProtectedLiquidity", 300, "minor_protected")
        ])
      );
      return;
    }
    send(res, 200, documentBody(payload));
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const { port } = server.address();
  return {
    baseUrl: `http://${host}:${port}`,
    token,
    calls,
    releasePosition() {
      holdPosition = false;
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}
