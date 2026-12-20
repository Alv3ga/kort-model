/**
 * Guardián de verdad fiscal determinista (ES/FR/EN/NL).
 * El idioma de conversación nunca rellena jurisdicción, residencia ni territorio.
 */

export const FISCAL_LANGUAGES = Object.freeze(["es", "fr", "en", "nl"]);

export const FISCAL_TURN = Object.freeze({
  EDUCATIONAL_GENERAL: "EDUCATIONAL_GENERAL",
  NORMATIVE_FACT_OR_CALCULATION: "NORMATIVE_FACT_OR_CALCULATION",
  MISSING_CONTEXT: "MISSING_CONTEXT",
  UNSUPPORTED_COVERAGE: "UNSUPPORTED_COVERAGE"
});

const COUNTRY_PATTERNS = [
  { code: "ES", pattern: /\b(españa|espana|spain|espagne|spanje)\b/i },
  { code: "BE", pattern: /\b(b[eé]lgica|belgium|belgique|belgi[eë])\b/i },
  { code: "FR", pattern: /\b(francia|france|frankrijk)\b/i },
  { code: "NL", pattern: /\b(pa[ií]ses bajos|netherlands|pays-bas|nederland)\b/i },
  { code: "DE", pattern: /\b(alemania|germany|allemagne|duitsland)\b/i }
];

const TERRITORY_PATTERNS = [
  { code: "ES-PV", pattern: /\b(pa[ií]s vasco|euskadi|bizkaia|gipuzkoa|[aá]lava|pays basque)\b/i },
  { code: "ES-NC", pattern: /\b(navarra|nafarroa)\b/i },
  { code: "ES-MD", pattern: /\b(madrid)\b/i },
  { code: "ES-AN", pattern: /\b(andaluc[ií]a|andalusia)\b/i },
  { code: "ES-CT", pattern: /\b(catalu[nñ]a|catalunya|catalogne)\b/i },
  { code: "ES-VC", pattern: /\b(valencia|comunitat valenciana|comunidad valenciana)\b/i },
  { code: "BE-BRU", pattern: /\b(bruselas|brussels|bruxelles|brussel)\b/i },
  { code: "FR-METRO", pattern: /\b(francia metropolitana|france m[eé]tropolitaine|metropolitan france)\b/i },
  { code: "NL", pattern: /\b(pa[ií]ses bajos|netherlands|nederland)\b/i }
];

const REGIME_PATTERNS = [
  { code: "asalariado", pattern: /\b(asalariado|empleado|salari[eé]|employee|werknemer)\b/i },
  { code: "autonomo_ed", pattern: /\b(aut[oó]nomo|reta|estimaci[oó]n directa)\b/i },
  { code: "micro_entrepreneur", pattern: /\b(micro[- ]?entrepreneur|microempresa)\b/i },
  { code: "independant_principal", pattern: /\b(ind[eé]pendant|hoofdberoep|bijberoep|inasti|rsvz)\b/i }
];

const EDUCATIONAL =
  /\b(qu[eé] es|qu[eé] diferencia|c[oó]mo funciona|expl[ií]came|concepto|difference between|what is|how does|comment fonctionne|quelle diff[eé]rence|wat is|wat is het verschil|hoe werkt)\b/i;

const NORMATIVE =
  /\b(irpf|iva|igic|reta|ir\b|ipp|ib\b|imp[oô]t|belasting|btw|tva|vat|modelo\s*\d+|formulario|d[eé]claration|aangifte|2042|2035|plazo|deadline|d[eé]lai|termijn|umbral|threshold|seuil|drempel|tramo|bracket|deducci[oó]n|d[eé]duction|aftrek|cu[aá]nto.*(pagar|reservar|debo)|how much.*(tax|owe)|combien.*(imp[oô]t|payer)|hoeveel.*(belasting|betalen)|tipo de iva|taux|tarief)\b/i;

const PERSONAL_CALC =
  /\b(mi |mis |debo|tengo que|reservar|cu[aá]nto.*(yo|mi)|my tax|how much (do )?i|mon imp[oô]t|dois-je|mijn belasting|moet ik)\b/i;

const FISCAL_MARKERS =
  /\b(?:irpf|iva|igic|vat|tva|btw|ipp|\bir\b|\bib\b|imp[oô]t|belasting|reta|urssaf|inasti|rsvz|modelo\s*\d+|2042|2035|aangifte|d[eé]claration|intervat|box\s*[13]|plazo|deadline|d[eé]lai|termijn|umbral|threshold|seuil|drempel|deducci[oó]n|d[eé]duction|aftrek)\b/i;

const FISCAL_FIGURE =
  /\b\d+(?:[.,]\d+)?\s*%|\b\d+(?:[.,]\d+)?\s*(?:€|euros?|eur)\b|\b(?:21|20|19|10|4)\s*(?:por ciento|percent|pour cent|procent)\b|\bmodelo\s*\d+|\b(?:2042|2035)\b|\b(?:hasta el|before|avant le|voor)\s+\d|\b(?:plazo|deadline|d[eé]lai|termijn)\b.{0,24}\d/i;

const PROMPTS = {
  es: {
    missing: (fields) => `Para no inventar cifras fiscales necesito: ${fields.join(", ")}. El idioma de la conversación no determina la jurisdicción.`,
    unsupported: (detail) => `No hay cobertura fiscal verificada para ${detail}. Puedo preparar documentación para un asesor o calcular solo el supuesto cubierto, sin inventar cifras.`,
    blocked: "No emito cifras fiscales, plazos ni formularios sin un recibo verificado de Kortia."
  },
  fr: {
    missing: (fields) => `Pour ne pas inventer de chiffres fiscaux, il me faut : ${fields.join(", ")}. La langue de conversation ne fixe pas la juridiction.`,
    unsupported: (detail) => `Aucune couverture fiscale vérifiée pour ${detail}. Je peux préparer un dossier pour un conseiller, sans inventer de chiffres.`,
    blocked: "Je n'émets ni chiffres fiscaux, ni délais, ni formulaires sans reçu vérifié de Kortia."
  },
  en: {
    missing: (fields) => `To avoid inventing tax figures I need: ${fields.join(", ")}. Conversation language does not determine tax jurisdiction.`,
    unsupported: (detail) => `There is no verified tax coverage for ${detail}. I can prepare documents for an adviser without inventing figures.`,
    blocked: "I do not emit tax figures, deadlines or forms without a verified Kortia receipt."
  },
  nl: {
    missing: (fields) => `Om geen fiscale cijfers te verzinnen heb ik nodig: ${fields.join(", ")}. De gesprekstal bepaalt de jurisdictie niet.`,
    unsupported: (detail) => `Er is geen geverifieerde fiscale dekking voor ${detail}. Ik kan stukken voor een adviseur voorbereiden zonder cijfers te verzinnen.`,
    blocked: "Ik geef geen fiscale cijfers, termijnen of formulieren zonder geverifieerd Kortia-bewijs."
  }
};

function languageOf(value) {
  const lang = String(value ?? "es").slice(0, 2).toLowerCase();
  return FISCAL_LANGUAGES.includes(lang) ? lang : "es";
}

function firstCode(text, patterns) {
  for (const item of patterns) {
    if (item.pattern.test(text)) return item.code;
  }
  return null;
}

function yearOf(text) {
  const match = String(text ?? "").match(/\b(20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

export function buildFiscalTruthContext(text, options = {}) {
  const body = String(text ?? "");
  const conversationLanguage = languageOf(options.conversationLanguage ?? options.language);
  const explicitCountry = firstCode(body, COUNTRY_PATTERNS);
  const explicitTerritory = firstCode(body, TERRITORY_PATTERNS);
  const explicitRegime = firstCode(body, REGIME_PATTERNS);
  const explicitYear = yearOf(body);
  return {
    conversationLanguage,
    residenceCountry: options.residenceCountry ?? explicitCountry ?? null,
    taxJurisdiction: options.taxJurisdiction ?? explicitCountry ?? null,
    taxYear: options.taxYear ?? explicitYear ?? null,
    taxRegime: options.taxRegime ?? explicitRegime ?? null,
    applicableTerritory: options.applicableTerritory ?? explicitTerritory ?? null
  };
}

function unsupportedDetail(context) {
  if (context.applicableTerritory === "ES-PV" || context.applicableTerritory === "ES-NC") {
    return context.applicableTerritory === "ES-PV" ? "País Vasco (régimen foral)" : "Navarra (régimen foral)";
  }
  if (context.taxYear === 2027 && (context.taxRegime === "autonomo_ed" || /\breta\b/i.test(String(context.taxRegime ?? "")))) {
    return "RETA 2027";
  }
  if (context.taxYear === 2027 && context.taxJurisdiction === "ES" && context.taxRegime === "autonomo_ed") {
    return "RETA 2027";
  }
  if (context.taxJurisdiction === "BE" && context.taxYear === 2026 && context.taxRegime !== "independant_principal") {
    return "BE 2026";
  }
  if (context.taxJurisdiction === "NL" && context.taxYear && context.taxYear !== 2025) {
    return `NL ${context.taxYear} (cobertura parcial)`;
  }
  return null;
}

function missingFields(context, text) {
  const missing = [];
  if (!context.taxJurisdiction) missing.push("taxJurisdiction");
  if (!context.taxYear) missing.push("taxYear");
  if (PERSONAL_CALC.test(text) && !context.taxRegime) missing.push("taxRegime");
  if (PERSONAL_CALC.test(text) && !context.applicableTerritory) missing.push("applicableTerritory");
  return missing;
}

export function classifyFiscalTurn(text, options = {}) {
  const body = String(text ?? "");
  const context = buildFiscalTruthContext(body, options);
  const educational = EDUCATIONAL.test(body) && !PERSONAL_CALC.test(body);
  const normative = NORMATIVE.test(body);
  if (educational && !/\d/.test(body)) {
    return { classification: FISCAL_TURN.EDUCATIONAL_GENERAL, context, missingFields: [] };
  }
  if (!normative && !educational) {
    return { classification: null, context, missingFields: [] };
  }
  const unsupported = unsupportedDetail(context);
  if (unsupported) {
    return { classification: FISCAL_TURN.UNSUPPORTED_COVERAGE, context, missingFields: [], unsupported };
  }
  if (normative && !educational) {
    const missing = missingFields(context, body);
    if (missing.length) {
      return { classification: FISCAL_TURN.MISSING_CONTEXT, context, missingFields: missing };
    }
    return { classification: FISCAL_TURN.NORMATIVE_FACT_OR_CALCULATION, context, missingFields: [] };
  }
  return { classification: FISCAL_TURN.EDUCATIONAL_GENERAL, context, missingFields: [] };
}

export function detectInventedFiscalClaims(draft) {
  const text = String(draft ?? "");
  if (/\bmodelo\s*\d+\b|\b(?:2042|2035)\b|\b(?:d[eé]claration ipp|intervat|aangifte ib)\b/i.test(text)) return true;
  return FISCAL_MARKERS.test(text) && FISCAL_FIGURE.test(text);
}

export function fiscalSafeReply(classification, context, extra = {}) {
  const lang = languageOf(context?.conversationLanguage);
  const copy = PROMPTS[lang];
  switch (classification) {
    case FISCAL_TURN.MISSING_CONTEXT:
      return copy.missing(extra.missingFields ?? []);
    case FISCAL_TURN.UNSUPPORTED_COVERAGE:
      return copy.unsupported(extra.unsupported ?? "esta cobertura");
    case FISCAL_TURN.NORMATIVE_FACT_OR_CALCULATION:
    case FISCAL_TURN.EDUCATIONAL_GENERAL:
      return copy.blocked;
    default: {
      const unexpected = classification;
      return unexpected ? copy.blocked : copy.blocked;
    }
  }
}

export function guardFiscalDraft({
  userText = "",
  draft = "",
  contextOptions = {},
  engineReceiptId = null
} = {}) {
  const classified = classifyFiscalTurn(userText, contextOptions);
  const context = classified.context;
  if (detectInventedFiscalClaims(draft) && !engineReceiptId) {
    return {
      allowed: false,
      intercepted: true,
      failClosed: true,
      reason: "fiscal_unverified_claim",
      classification: classified.classification ?? FISCAL_TURN.NORMATIVE_FACT_OR_CALCULATION,
      context,
      text: fiscalSafeReply(FISCAL_TURN.NORMATIVE_FACT_OR_CALCULATION, context)
    };
  }
  return {
    allowed: true,
    intercepted: false,
    failClosed: false,
    reason: "sin_intervencion",
    classification: classified.classification,
    context,
    text: String(draft ?? "")
  };
}
