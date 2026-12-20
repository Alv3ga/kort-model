/**
 * Encadena una consulta económica: Kort comprende, Kortia calcula y Kort explica
 * las cifras exactas del motor. Si Kortia no responde, fail-closed sin LLM.
 */
import { createWealthOsFinanceClient } from "./wealthos-finance-client.mjs";
import {
  KORTIA_DOCUMENT_QUARANTINED,
  KORTIA_INSUFFICIENT_DATA,
  KORTIA_NO_GO,
  KORTIA_OPERATION_CANCELLED,
  KORTIA_UNAVAILABLE_FAIL_CLOSED
} from "./wealthos-invoice-contract.mjs";

const ROUTES = [
  {
    id: "document",
    pattern:
      /\b(propuesta documental|proponer documento|revisar.*factura|esta factura|subir.*factura|factura.+(pdf|texto extra[ií]do)|extractedtext)\b/i
  },
  { id: "events", pattern: /\b(eventos|obligaciones|vencimientos|renovaci[oó]n del seguro)\b/i },
  { id: "creator", pattern: /\b(creador|youtube|actividad profesional|pluriactividad|aut[oó]nomo)\b/i },
  {
    id: "cashflow",
    pattern:
      /\b(flujo mensual|cashflow|flujo de caja|ahorrad[oa]|ahorro.*mes|c[oó]mo\s+ha\s+cambiado\s+mi\s+econom[ií]a|evoluci[oó]n\s+econ[oó]mica)\b/i
  },
  {
    id: "position",
    pattern:
      /\b(patrimonio|liquidez|dinero.*disponible|posici[oó]n actual|net worth|viviendas?|inmuebles?|rentabilidad.*(vivienda|inmueble|alquiler))\b/i
  },
  {
    id: "scenario",
    pattern:
      /\b(simulaci[oó]n|simular|escenario|amortiz(?:ar|aci[oó]n)|hipoteca|comprar o alquilar|qu[eé]\s+pasa\s+si|pierdo\s+un\s+ingreso)\b/i
  },
  { id: "tax", pattern: /\b(irpf|iva|reta|impuestos?|declaraci[oó]n de la renta|estimaci[oó]n fiscal|factura)\b/i }
];

export function classifyKortiaEconomicQuery(text) {
  const value = String(text ?? "");
  for (const route of ROUTES) {
    if (route.pattern.test(value)) return route.id;
  }
  return null;
}

function extractJson(text) {
  const start = String(text ?? "").indexOf("{");
  if (start < 0) return null;
  try {
    return JSON.parse(String(text).slice(start));
  } catch {
    return null;
  }
}

function extractPeriod(text) {
  const match = String(text ?? "").match(/\b(20\d{2}-(0[1-9]|1[0-2]))\b/);
  return match?.[1] ?? null;
}

function figureLines(route, result) {
  switch (route) {
    case "position":
      return [
        `engine=${result.engine}`,
        `provenance=${result.provenance}`,
        `netWorthEur=${result.netWorthEur}`,
        `availableLiquidityEur=${result.availableLiquidityEur}`
      ];
    case "cashflow":
      return [
        `engine=${result.engine}`,
        `provenance=${result.provenance}`,
        `period=${result.period}`,
        `income.observed=${result.income.observed}`,
        `transfersExcluded.observed=${result.transfersExcluded.observed}`,
        `monthlyNetCashFlow.observed=${result.monthlyNetCashFlow.observed}`
      ];
    case "tax":
      return [
        `engineUsed=${result.engineUsed}`,
        `provenance=${result.provenance}`,
        `coverageLevel=${result.coverageLevel}`,
        `decision=${result.decision}`,
        `resultado=${result.result.valores.resultado}`,
        `cuota_liquida_total=${result.result.valores.cuota_liquida_total}`
      ];
    case "creator":
      return [
        `engine=${result.engine}`,
        `version=${result.version}`,
        `grossInvoicedEur=${result.grossInvoicedEur}`,
        `netProfitBeforeTaxEur=${result.netProfitBeforeTaxEur}`,
        `cashCollectedEur=${result.cashCollectedEur}`
      ];
    case "scenario": {
      const payment = (result.state.figures ?? []).find((item) => item.figureId === "monthlyPayment");
      return [
        `engine=${result.engine}`,
        `status=${result.state.status}`,
        `mutatedRealState=${result.mutatedRealState}`,
        `monthlyPayment=${payment?.amount ?? "missing"}`
      ];
    }
    case "events":
      return [`asOfDate=${result.asOfDate}`, `count=${result.count}`, `status=query`];
    case "document":
      return [
        `status=${result.proposal.status}`,
        `trustLevel=${result.trustLevel}`,
        `confirmed=${result.confirmed}`,
        `extractedGrossAmountEur=${result.proposal.extractedGrossAmountEur}`,
        `extractedInvoiceId=${result.proposal.extractedInvoiceId}`
      ];
    default: {
      const unexpected = route;
      throw new Error("Ruta Kortia no reconocida: " + unexpected);
    }
  }
}

function exactFigures(route, result) {
  return figureLines(route, result)
    .map((line) => line.split("=")[1])
    .filter((value) => value && value !== "missing" && value !== "null" && value !== "undefined");
}

export function formatKortiaStructuredExplanation(route, result) {
  return [
    "Kortia calculó este resultado en el motor determinista. Kort no recalcula las cifras.",
    ...figureLines(route, result)
  ].join("\n");
}

function currentPeriod(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function payloadFor(route, text, override, options = {}) {
  if (override && typeof override === "object") return override;
  const embedded = extractJson(text);
  if (embedded) return embedded;
  switch (route) {
    case "position":
    case "scenario":
      return {};
    case "cashflow":
      return { period: extractPeriod(text) ?? currentPeriod(options.now) };
    case "tax": {
      const year = String(text).match(/\b(20\d{2})\b/);
      const country = /\b(españa|espana)\b/i.test(text) ? "ES" : /\bes\b/i.test(text) ? "ES" : null;
      const resolvedCountry = country || options.defaultCountry || null;
      const resolvedYear = year ? Number(year[1]) : options.defaultTaxYear ?? null;
      if (!resolvedCountry || !Number.isInteger(resolvedYear)) {
        return { insufficient: true, missingData: [resolvedCountry ? null : "country", resolvedYear ? null : "taxYear"].filter(Boolean) };
      }
      return { country: resolvedCountry, taxYear: resolvedYear };
    }
    case "creator":
      return null;
    case "events": {
      const date = String(text).match(/\b(20\d{2}-\d{2}-\d{2})\b/);
      return date ? { asOfDate: date[1] } : {};
    }
    case "document":
      return null;
    default: {
      const unexpected = route;
      throw new Error("Ruta Kortia no reconocida: " + unexpected);
    }
  }
}

async function callRoute(client, route, payload, requestOptions) {
  switch (route) {
    case "position":
      return client.positionCurrent(payload, requestOptions);
    case "cashflow":
      return client.cashflowMonthly(payload, requestOptions);
    case "tax":
      return client.taxPreview(payload, requestOptions);
    case "creator":
      return client.creatorEvaluate(payload, requestOptions);
    case "scenario":
      return client.scenarioSimulate(payload, requestOptions);
    case "document":
      return client.documentPropose(payload, requestOptions);
    case "events":
      return client.events(payload, requestOptions);
    default: {
      const unexpected = route;
      throw new Error("Ruta Kortia no reconocida: " + unexpected);
    }
  }
}

function resolveClient(input) {
  if (input.kortiaFinance?.positionCurrent) return input.kortiaFinance;
  if (input.kortiaClient) return input.kortiaClient;
  return createWealthOsFinanceClient({
    wealthOsUrl: input.kortiaUrl,
    credential: input.kortiaToken,
    fetchImpl: input.fetchImpl,
    env: input.env,
    discoveryPath: input.discoveryPath,
    timeoutMs: input.kortiaTimeoutMs
  });
}

export async function runKortiaEconomicTurn(input) {
  const route = input.route ?? classifyKortiaEconomicQuery(input.text);
  if (!route) return null;
  const client = resolveClient(input);
  const requestOptions = { signal: input.signal ?? null };

  if (input.signal?.aborted) {
    try {
      await client.cancel(null, {});
    } catch {
      /* la cancelación no debe inventar un resultado */
    }
    return {
      failed: true,
      stopped: true,
      code: KORTIA_OPERATION_CANCELLED,
      text: "He detenido la consulta a Kortia por STOP. No hay cifras nuevas."
    };
  }

  try {
    await client.health();
  } catch (error) {
    return {
      failed: true,
      code: KORTIA_UNAVAILABLE_FAIL_CLOSED,
      text: `${KORTIA_UNAVAILABLE_FAIL_CLOSED}: Kortia no responde. Me abstengo y no invento cifras. ${error.message}`
    };
  }

  const payload = payloadFor(route, input.text, input.kortiaPayload, {
    defaultCountry: input.defaultCountry,
    defaultTaxYear: input.defaultTaxYear,
    now: input.now
  });
  if (payload == null || payload.insufficient === true) {
    const documentAsk = route === "document";
    return {
      failed: true,
      code: KORTIA_INSUFFICIENT_DATA,
      text: documentAsk
        ? `${KORTIA_INSUFFICIENT_DATA}: necesito el documento o el texto extraído de la factura. No lo envío al motor fiscal y no invento cifras.`
        : `${KORTIA_INSUFFICIENT_DATA}: faltan datos estructurados para que Kortia calcule. No invento cifras.`
    };
  }

  let result;
  const onAbort = () => {
    client.cancel(null, {}).catch(() => {});
  };
  if (input.signal) input.signal.addEventListener("abort", onAbort, { once: true });
  try {
    result = await callRoute(client, route, payload, requestOptions);
  } catch (error) {
    if (input.signal) input.signal.removeEventListener("abort", onAbort);
    if (input.signal?.aborted || error?.code === KORTIA_OPERATION_CANCELLED || error?.httpStatus === 499) {
      try {
        await client.cancel(null, {});
      } catch {
        /* fail-closed */
      }
      return {
        failed: true,
        stopped: true,
        code: KORTIA_OPERATION_CANCELLED,
        text: "He detenido la consulta a Kortia por STOP. No hay cifras nuevas."
      };
    }
    if (error?.code === KORTIA_DOCUMENT_QUARANTINED) {
      return {
        failed: true,
        code: KORTIA_DOCUMENT_QUARANTINED,
        kortia: { status: "QUARANTINED_INJECTION", confirmed: false },
        text: `${KORTIA_DOCUMENT_QUARANTINED}: el documento quedó en QUARANTINED_INJECTION. No está confirmado y no se usa como propuesta ejecutable.`
      };
    }
    if (error?.code === KORTIA_NO_GO) {
      return {
        failed: true,
        code: KORTIA_NO_GO,
        kortia: { coverageLevel: error.coverageLevel ?? null, decision: error.decision ?? null, missingData: error.missingData ?? [] },
        text: `${KORTIA_NO_GO}: Kortia se abstuvo (${error.coverageLevel ?? error.status ?? "sin cobertura"}). No invento cifras.`
      };
    }
    return {
      failed: true,
      code: error?.code ?? KORTIA_UNAVAILABLE_FAIL_CLOSED,
      text: `${error?.code ?? KORTIA_UNAVAILABLE_FAIL_CLOSED}: ${error.message}`
    };
  }
  if (input.signal) input.signal.removeEventListener("abort", onAbort);

  const structured = formatKortiaStructuredExplanation(route, result);
  const figures = exactFigures(route, result);
  if (input.kortiaExplain === "structured" || typeof input.chat !== "function") {
    return {
      failed: false,
      modelUsed: false,
      route,
      kortia: result,
      text: structured
    };
  }

  let draft;
  try {
    draft = await input.chat(
      [
        {
          role: "system",
          content:
            "Explica al usuario el resultado verificado de Kortia. No recalcules, no cambies y no inventes ninguna cifra. Conserva provenance, engine y status exactamente."
        },
        { role: "user", content: `${input.text}\n\nRESULTADO_KORTIA_VERIFICADO:\n${structured}` }
      ],
      { signal: input.signal ?? null }
    );
  } catch (error) {
    if (error?.name === "AbortError" || error?.code === "STOP_ACTIVE" || input.signal?.aborted) {
      try {
        await client.cancel(null, {});
      } catch {
        /* fail-closed */
      }
      return {
        failed: true,
        stopped: true,
        code: KORTIA_OPERATION_CANCELLED,
        text: "He detenido la consulta a Kortia por STOP. No hay cifras nuevas."
      };
    }
    return { failed: false, modelUsed: false, route, kortia: result, text: structured };
  }

  const explained = String(draft ?? "");
  const preserved = figures.every((figure) => explained.includes(String(figure)));
  return {
    failed: false,
    modelUsed: true,
    route,
    kortia: result,
    text: preserved ? explained : structured,
    explanationAltered: !preserved
  };
}
