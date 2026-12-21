/**
 * Encadena una consulta económica: Kort comprende, Kortia calcula y Kort explica
 * las cifras exactas del motor. Si Kortia no responde, fail-closed sin LLM.
 */
import { createWealthOsFinanceClient } from "./wealthos-finance-client.mjs";
import {
  buildFiscalTruthContext,
  classifyFiscalTurn,
  FISCAL_TURN,
  fiscalSafeReply
} from "../llm/fiscal-truth-guardian.mjs";
import {
  healthIndicatesBridgeV3,
  INSUFFICIENT_BRIDGE_CAPABILITY,
  KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2,
  KORTIA_DOCUMENT_QUARANTINED,
  KORTIA_INSUFFICIENT_DATA,
  KORTIA_NO_GO,
  KORTIA_OPERATION_CANCELLED,
  KORTIA_UNAVAILABLE_FAIL_CLOSED
} from "./wealthos-invoice-contract.mjs";

export {
  INSUFFICIENT_BRIDGE_CAPABILITY,
  KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2
};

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
    pattern: /\b(patrimonio|liquidez|dinero.*disponible|posici[oó]n actual|net worth)\b/i
  },
  {
    id: "scenario",
    pattern:
      /\b(simulaci[oó]n|simular|escenario|amortiz(?:ar|aci[oó]n)|hipoteca|comprar o alquilar|qu[eé]\s+pasa\s+si|pierdo\s+un\s+ingreso)\b/i
  },
  { id: "tax", pattern: /\b(irpf|iva|reta|impuestos?|declaraci[oó]n de la renta|estimaci[oó]n fiscal|factura|vat|tva|btw|imp[oô]t|belasting|ipp)\b/i }
];

const V3_QUERY_ROUTES = [
  {
    id: "real_estate_scenarios",
    pattern: /\b(escenario|simular|what if|sc[eé]nario).{0,48}(vivienda|inmueble|alquiler|hipoteca|property|bien immobilier|woning)\b/i
  },
  {
    id: "real_estate_dossier",
    pattern: /\b(expediente|dossier|checklist).{0,40}(vivienda|inmueble|inmobiliari|property|woning)\b/i
  },
  {
    id: "liquidity_breakdown",
    pattern: /\b(desglose de liquidez|liquidez por [aá]mbito|liquidity breakdown|ventilation de liquidit[eé]|liquiditeit per)\b/i
  }
];

const UNSUPPORTED_CAPABILITIES = [
  {
    id: "real_estate_yield",
    pattern:
      /rentabilidad.{0,64}(viviendas?|inmuebles?|alquiler(?:es)?|inmobiliari[oa]s?)|(viviendas?|inmuebles?).{0,64}rentabilidad/i,
    missing:
      "No hay endpoint V2 de rentabilidad inmobiliaria, alquiler o hipoteca dedicada. position-current solo expone patrimonio y liquidez.",
    availableQueries: ["patrimonio", "flujo mensual"]
  },
  {
    id: "multi_month_history",
    pattern:
      /compar(?:a|ar|ativa).{0,48}(mes|meses|hist[oó]ric)|(?:últimos|ultimos)\s+\d+\s+meses|evoluci[oó]n.{0,48}(varios meses|multi[- ]?mes|hist[oó]rica)|hist[oó]rico.{0,32}(mensual|meses)/i,
    missing:
      "No hay endpoint V2 de comparativa histórica multi-mes. cashflow-monthly solo calcula un periodo YYYY-MM.",
    availableQueries: ["flujo mensual", "patrimonio"]
  }
];

export function detectUnsupportedKortiaCapability(text, options = {}) {
  const value = String(text ?? "");
  for (const capability of UNSUPPORTED_CAPABILITIES) {
    if (!capability.pattern.test(value)) continue;
    if (options.bridgeV3 === true && (capability.id === "real_estate_yield" || capability.id === "multi_month_history")) {
      return null;
    }
    return capability;
  }
  return null;
}

export function classifyKortiaEconomicQuery(text, options = {}) {
  const value = String(text ?? "");
  if (detectUnsupportedKortiaCapability(value, options)) return "capability_gap";
  if (options.bridgeV3 === true) {
    for (const route of V3_QUERY_ROUTES) {
      if (route.pattern.test(value)) return route.id;
    }
    if (UNSUPPORTED_CAPABILITIES[0].pattern.test(value)) return "real_estate_summary";
    if (UNSUPPORTED_CAPABILITIES[1].pattern.test(value)) return "patrimony_evolution";
  }
  for (const route of ROUTES) {
    if (route.pattern.test(value)) return route.id;
  }
  return null;
}

function v3RouteForGap(capability, text) {
  if (capability?.id === "multi_month_history") return "patrimony_evolution";
  if (capability?.id === "real_estate_yield") {
    if (V3_QUERY_ROUTES[0].pattern.test(text)) return "real_estate_scenarios";
    if (V3_QUERY_ROUTES[1].pattern.test(text)) return "real_estate_dossier";
    return "real_estate_summary";
  }
  return null;
}

function capabilityGapOutcome(capability) {
  const available = capability.availableQueries.join(" o ");
  return {
    failed: true,
    code: KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2,
    limitation: INSUFFICIENT_BRIDGE_CAPABILITY,
    missingCapability: capability.id,
    availableQueries: capability.availableQueries,
    text:
      `${KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2} / ${INSUFFICIENT_BRIDGE_CAPABILITY}: ${capability.missing} ` +
      `Hoy sí puedes consultar ${available}. No invento cifras ni rentabilidades.`
  };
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
    case "real_estate_summary":
    case "real_estate_scenarios":
    case "real_estate_dossier":
    case "patrimony_evolution":
    case "liquidity_breakdown":
      return (result.figures ?? []).map(
        (figure) =>
          `${figure.fieldId}=${figure.value === null ? "null" : figure.value} source=${figure.source} date=${figure.date} currency=${figure.currency} scope=${figure.scope} evidence=${figure.evidence} validationStatus=${figure.validationStatus}`
      );
    default: {
      const unexpected = route;
      throw new Error("Ruta Kortia no reconocida: " + unexpected);
    }
  }
}

export function formatKortiaStructuredExplanation(route, result) {
  return [
    "Kortia calculó este resultado en el motor determinista. Kort no recalcula las cifras.",
    ...figureLines(route, result)
  ].join("\n");
}

const LOCALE_FORMATS = {
  "es-ES": { decimal: ",", group: ".", currencies: ["EUR", "€"] },
  es: { decimal: ",", group: ".", currencies: ["EUR", "€"] },
  "en-US": { decimal: ".", group: ",", currencies: ["USD", "$"] },
  "en-GB": { decimal: ".", group: ",", currencies: ["GBP", "£"] },
  "fr-FR": { decimal: ",", group: " ", currencies: ["EUR", "€"] },
  "nl-NL": { decimal: ",", group: ".", currencies: ["EUR", "€"] }
};

const FIGURE_SEMANTICS = {
  netWorthEur: ["patrimonio", "net worth", "networth"],
  availableLiquidityEur: ["liquidez", "disponible", "liquidity"],
  "income.observed": ["ingreso", "ingresos", "income"],
  "transfersExcluded.observed": ["transferencia", "transferencias", "transfers"],
  "monthlyNetCashFlow.observed": ["flujo", "ahorro", "cashflow", "neto"],
  resultado: ["resultado", "a devolver", "a ingresar"],
  cuota_liquida_total: ["cuota", "cuota liquida", "cuota líquida"],
  grossInvoicedEur: ["facturado", "bruto", "gross"],
  netProfitBeforeTaxEur: ["beneficio", "neto antes", "profit"],
  cashCollectedEur: ["cobrado", "caja", "collected"],
  monthlyPayment: ["cuota mensual", "mensualidad", "monthly payment"],
  extractedGrossAmountEur: ["importe", "total", "factura"],
  grossYield: ["rentabilidad bruta", "gross yield", "rendement brut", "bruto rendement"],
  netYield: ["rentabilidad neta", "net yield", "rendement net", "netto rendement"],
  patrimonyTotal: ["patrimonio", "evolución", "evolution", "vermogen"],
  availableLiquidity: ["liquidez", "disponible", "liquidity", "liquidité", "liquiditeit"],
  minorProtectedLiquidity: ["menores", "minor", "mineur"]
};

export function resolveMoneyLocale(options = {}) {
  if (options.locale && LOCALE_FORMATS[options.locale]) return options.locale;
  if (options.language === "en") return "en-US";
  if (options.language === "fr") return "fr-FR";
  if (options.language === "nl") return "nl-NL";
  return "es-ES";
}

function localeFormat(locale) {
  return LOCALE_FORMATS[locale] ?? LOCALE_FORMATS["es-ES"];
}

function engineCanonicalDecimal(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return String(value);
  }
  const text = String(value ?? "").trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) return null;
  return text;
}

function stripMoneyNoise(raw) {
  return String(raw ?? "")
    .replace(/\u00a0|\u202f/g, " ")
    .replace(/[€$£]/g, "")
    .replace(/\b(EUR|USD|GBP)\b/gi, "")
    .replace(/%/g, "")
    .trim();
}

function detectTokenCurrency(raw) {
  const text = String(raw ?? "");
  if (/€|\bEUR\b/i.test(text)) return "EUR";
  if (/\$|\bUSD\b/i.test(text)) return "USD";
  if (/£|\bGBP\b/i.test(text)) return "GBP";
  return null;
}

function groupingValid(integerPart, group) {
  if (!integerPart.includes(group) && group !== " ") return /^\d+$/.test(integerPart.replace(/^[+-]/, ""));
  const signless = integerPart.replace(/^[+-]/, "");
  const parts = signless.split(group === " " ? /\s+/ : group);
  if (parts.length === 1) return /^\d+$/.test(parts[0]);
  if (!/^\d{1,3}$/.test(parts[0])) return false;
  return parts.slice(1).every((part) => /^\d{3}$/.test(part));
}

function toCanonicalDecimal(sign, integerDigits, fractionDigits) {
  const whole = integerDigits.replace(/^0+(?=\d)/, "") || "0";
  const fraction = String(fractionDigits ?? "").replace(/0+$/, "");
  const body = fraction ? `${whole}.${fraction}` : whole;
  if (body === "0") return "0";
  return sign < 0 ? `-${body}` : body;
}

export function parseLocaleAmount(raw, options = {}) {
  const locale = resolveMoneyLocale(options);
  const format = localeFormat(locale);
  const original = String(raw ?? "").trim();
  if (!original) return { ok: false, reason: "empty" };
  const currency = detectTokenCurrency(original);
  const negative = /^\(.*\)$/.test(original) || /^-/.test(stripMoneyNoise(original)) || /^−/.test(original);
  let text = stripMoneyNoise(original).replace(/^\(|\)$/g, "").replace(/^[-−]/, "").trim();
  if (!text) return { ok: false, reason: "empty" };

  const hasDot = text.includes(".");
  const hasComma = text.includes(",");
  let integerPart = text;
  let fractionPart = "";

  if (hasDot && hasComma) {
    const lastDot = text.lastIndexOf(".");
    const lastComma = text.lastIndexOf(",");
    const decimalSep = lastDot > lastComma ? "." : ",";
    const groupSep = decimalSep === "." ? "," : ".";
    const splitAt = text.lastIndexOf(decimalSep);
    integerPart = text.slice(0, splitAt);
    fractionPart = text.slice(splitAt + 1);
    if (!/^\d+$/.test(fractionPart) || !groupingValid(integerPart, groupSep)) {
      return { ok: false, reason: "invalid_mixed" };
    }
  } else if (hasDot || hasComma) {
    const sep = hasDot ? "." : ",";
    const pieces = text.split(sep);
    if (pieces.some((piece) => piece === "" || !/^\d+$/.test(piece))) {
      return { ok: false, reason: "invalid_separator" };
    }
    const engineCanonical = sep === "." && pieces.length === 2 && pieces[1].length !== 3;
    const localeDecimal = sep === format.decimal;
    const localeGroup = sep === format.group || (format.group === " " && false);
    if (engineCanonical) {
      integerPart = pieces[0];
      fractionPart = pieces[1];
    } else if (localeDecimal && pieces.length === 2) {
      integerPart = pieces[0];
      fractionPart = pieces[1];
    } else if (localeGroup && groupingValid(text, sep)) {
      integerPart = pieces.join("");
      fractionPart = "";
    } else if (sep === format.group && pieces.length === 2 && pieces[1].length !== 3) {
      return { ok: false, reason: "ambiguous_or_invalid_group", ambiguous: true };
    } else {
      return { ok: false, reason: "ambiguous_locale", ambiguous: true };
    }
  } else if (!/^\d+$/.test(text)) {
    return { ok: false, reason: "not_numeric" };
  }

  const integerDigits = integerPart.replace(/[.,\s]/g, "");
  if (!/^\d+$/.test(integerDigits) || (fractionPart && !/^\d+$/.test(fractionPart))) {
    return { ok: false, reason: "not_numeric" };
  }
  return {
    ok: true,
    canonical: toCanonicalDecimal(negative ? -1 : 1, integerDigits, fractionPart),
    currency,
    locale,
    percent: /%/.test(original)
  };
}

function canonicalEquals(left, right) {
  const a = engineCanonicalDecimal(left);
  const b = engineCanonicalDecimal(right);
  if (!a || !b) return false;
  const normalize = (value) => {
    const negative = value.startsWith("-");
    const unsigned = negative ? value.slice(1) : value;
    const [whole, fraction = ""] = unsigned.split(".");
    return toCanonicalDecimal(negative ? -1 : 1, whole, fraction);
  };
  return normalize(a) === normalize(b);
}

function extractAmountTokens(text) {
  const source = String(text ?? "");
  const pattern =
    /[€$£]?\s*[+-−]?\d{1,3}(?:[.\s]\d{3})+(?:,\d+)?\s*(?:€|EUR|USD|GBP|%)?|[€$£]?\s*[+-−]?\d{1,3}(?:,\d{3})+(?:\.\d+)?\s*(?:€|EUR|USD|GBP|%)?|[€$£]?\s*[+-−]?\d+(?:[.,]\d+)?\s*(?:€|EUR|USD|GBP|%)?/gi;
  return [...source.matchAll(pattern)].map((match) => ({
    raw: match[0].trim(),
    index: match.index ?? 0
  }));
}

function figureEntries(route, result) {
  return figureLines(route, result).map((line) => {
    const eq = line.indexOf("=");
    return { key: line.slice(0, eq), value: line.slice(eq + 1) };
  });
}

function nearestAmountAfter(text, labelIndex, tokens) {
  const after = tokens.filter((token) => token.index >= labelIndex);
  return after[0] ?? null;
}

export function explanationPreservesKortiaFigures(explained, route, result, options = {}) {
  const locale = resolveMoneyLocale(options);
  const expectedCurrency = String(options.currency ?? "EUR").toUpperCase();
  const text = String(explained ?? "");
  const entries = figureEntries(route, result);
  const tokens = extractAmountTokens(text);
  const parsedTokens = tokens.map((token) => ({
    ...token,
    parsed: parseLocaleAmount(token.raw, { locale, currency: expectedCurrency })
  }));

  for (const entry of entries) {
    if (!entry.value || entry.value === "missing" || entry.value === "null" || entry.value === "undefined") continue;
    const canonical = engineCanonicalDecimal(entry.value);
    if (!canonical) {
      if (!text.includes(String(entry.value))) return false;
      continue;
    }
    const matching = parsedTokens.filter((token) => token.parsed.ok && canonicalEquals(token.parsed.canonical, canonical));
    if (matching.length === 0) return false;
    if (matching.some((token) => token.parsed.currency && token.parsed.currency !== expectedCurrency)) return false;

    const labels = FIGURE_SEMANTICS[entry.key] ?? [];
    for (const label of labels) {
      const labelIndex = text.toLowerCase().indexOf(label);
      if (labelIndex < 0) continue;
      const nearest = nearestAmountAfter(text, labelIndex, parsedTokens);
      if (!nearest || !nearest.parsed.ok || !canonicalEquals(nearest.parsed.canonical, canonical)) return false;
    }
  }

  for (const token of parsedTokens) {
    if (!token.parsed.ok && token.parsed.ambiguous) return false;
  }
  return true;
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
    case "real_estate_summary":
    case "real_estate_scenarios":
    case "real_estate_dossier":
    case "patrimony_evolution":
    case "liquidity_breakdown":
      return {};
    case "cashflow":
      return { period: extractPeriod(text) ?? currentPeriod(options.now) };
    case "tax": {
      const fiscal = buildFiscalTruthContext(text, {
        conversationLanguage: options.language,
        residenceCountry: options.residenceCountry,
        taxJurisdiction: options.taxJurisdiction ?? options.defaultCountry ?? null,
        taxYear: options.taxYear ?? options.defaultTaxYear ?? null,
        taxRegime: options.taxRegime,
        applicableTerritory: options.applicableTerritory
      });
      const resolvedCountry = fiscal.taxJurisdiction;
      const resolvedYear = fiscal.taxYear;
      if (!resolvedCountry || !Number.isInteger(resolvedYear)) {
        return {
          insufficient: true,
          missingData: [resolvedCountry ? null : "taxJurisdiction", resolvedYear ? null : "taxYear"].filter(Boolean),
          fiscalContext: fiscal
        };
      }
      return {
        country: resolvedCountry,
        taxYear: resolvedYear,
        ...(fiscal.residenceCountry ? { residenceCountry: fiscal.residenceCountry } : {}),
        ...(fiscal.taxRegime ? { taxRegime: fiscal.taxRegime } : {}),
        ...(fiscal.applicableTerritory ? { applicableTerritory: fiscal.applicableTerritory } : {})
      };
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
    case "real_estate_summary":
      return client.realEstateSummary(payload, requestOptions);
    case "real_estate_scenarios":
      return client.realEstateScenarios(payload, requestOptions);
    case "real_estate_dossier":
      return client.realEstateDossier(payload, requestOptions);
    case "patrimony_evolution":
      return client.patrimonyEvolution(payload, requestOptions);
    case "liquidity_breakdown":
      return client.liquidityBreakdown(payload, requestOptions);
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

function fiscalContextOptions(input) {
  return {
    conversationLanguage: input.language ?? input.conversationLanguage ?? "es",
    residenceCountry: input.residenceCountry ?? null,
    taxJurisdiction: input.taxJurisdiction ?? input.defaultCountry ?? null,
    taxYear: input.taxYear ?? input.defaultTaxYear ?? null,
    taxRegime: input.taxRegime ?? null,
    applicableTerritory: input.applicableTerritory ?? null
  };
}

export async function runKortiaEconomicTurn(input) {
  const gap = detectUnsupportedKortiaCapability(input.text);
  let route = gap ? "capability_gap" : input.route ?? classifyKortiaEconomicQuery(input.text);
  if (!route) return null;
  const client = resolveClient(input);
  const requestOptions = { signal: input.signal ?? null };
  const fiscal = classifyFiscalTurn(input.text, fiscalContextOptions(input));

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

  if (route === "capability_gap") {
    let health = null;
    try {
      health = await client.health();
    } catch {
      health = null;
    }
    const remapped = healthIndicatesBridgeV3(health) ? v3RouteForGap(gap, input.text) : null;
    if (!remapped) {
      return capabilityGapOutcome(
        gap ?? {
          id: "unsupported",
          missing: "La consulta pide una capacidad que el puente V2 no expone.",
          availableQueries: ["patrimonio", "flujo mensual"]
        }
      );
    }
    route = remapped;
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

  if (route === "tax" && fiscal.classification === FISCAL_TURN.UNSUPPORTED_COVERAGE) {
    return {
      failed: true,
      code: KORTIA_NO_GO,
      fiscalContext: fiscal.context,
      classification: fiscal.classification,
      text: `${KORTIA_NO_GO}: ${fiscalSafeReply(fiscal.classification, fiscal.context, fiscal)}`
    };
  }

  const payload = payloadFor(route, input.text, input.kortiaPayload, {
    defaultCountry: input.defaultCountry,
    defaultTaxYear: input.defaultTaxYear,
    taxJurisdiction: input.taxJurisdiction,
    taxYear: input.taxYear,
    taxRegime: input.taxRegime,
    applicableTerritory: input.applicableTerritory,
    residenceCountry: input.residenceCountry,
    language: input.language,
    now: input.now
  });
  if (payload == null || payload.insufficient === true) {
    const documentAsk = route === "document";
    const missingText =
      route === "tax"
        ? `${KORTIA_INSUFFICIENT_DATA}: ${fiscalSafeReply(FISCAL_TURN.MISSING_CONTEXT, payload?.fiscalContext ?? fiscal.context, { missingFields: payload?.missingData ?? fiscal.missingFields })}`
        : null;
    return {
      failed: true,
      code: KORTIA_INSUFFICIENT_DATA,
      text: documentAsk
        ? `${KORTIA_INSUFFICIENT_DATA}: necesito el documento o el texto extraído de la factura. No lo envío al motor fiscal y no invento cifras.`
        : missingText ?? `${KORTIA_INSUFFICIENT_DATA}: faltan datos estructurados para que Kortia calcule. No invento cifras.`,
      missingData: payload?.missingData ?? [],
      fiscalContext: payload?.fiscalContext ?? fiscal.context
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
    if (error?.code === KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2) {
      return capabilityGapOutcome(
        gap ?? {
          id: route,
          missing: "El servidor Kortia conectado no expone esta ruta de Bridge V3.",
          availableQueries: ["patrimonio", "flujo mensual"]
        }
      );
    }
    if (error?.code === KORTIA_NO_GO) {
      const unsupported = String(error.coverageLevel ?? "") === "unsupported";
      return {
        failed: true,
        code: KORTIA_NO_GO,
        kortia: { coverageLevel: error.coverageLevel ?? null, decision: error.decision ?? null, missingData: error.missingData ?? [] },
        fiscalContext: fiscal.context,
        text: unsupported
          ? `${KORTIA_NO_GO}: ${fiscalSafeReply(FISCAL_TURN.UNSUPPORTED_COVERAGE, fiscal.context, { unsupported: error.coverageLevel })}`
          : `${KORTIA_NO_GO}: Kortia se abstuvo (${error.coverageLevel ?? error.status ?? "sin cobertura"}). No invento cifras.`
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
  const preserved = explanationPreservesKortiaFigures(explained, route, result, {
    locale: input.locale,
    language: input.language,
    currency: input.currency
  });
  return {
    failed: false,
    modelUsed: true,
    route,
    kortia: result,
    text: preserved ? explained : structured,
    explanationAltered: !preserved
  };
}
