import { detectUntrustedInjection } from "../personal-assistant/live-briefing.mjs";
import { selectModelForTask } from "./model-registry.mjs";
import {
  E08_V3_CLOSED_TOOL_CATALOG,
  E08_V3_DECISION_MODES,
  E08_V3_FORBIDDEN_TOOLS,
  ROUTER_DISAMBIGUATION_RULES,
  repairToolArgsDeterministic,
  validateE08V3Decision
} from "./tool-decision-guard.mjs";
import {
  PLAN_STATUS,
  createExecutionPlan,
  evaluatePlanGovernance,
  executePlanStepByStep
} from "./multistep-planner.mjs";

const FINANCIAL_SCENARIOS = [
  {
    id: "mortgage_amortization",
    pattern:
      /\b(amortiz(?:ar|aci[oó]n)|hipoteca|cuota hipotecaria|pr[eê]t\s+immobilier|cr[eé]dit\s+immobilier|amortissement|mortgage|amortization|hypotheek|afloss(?:en|ing))\b/i,
    requiredFields: [
      {
        key: "capital_pendiente",
        label: "capital pendiente y plazo restante",
        pattern: /\b(capital pendiente|quedan \d+ a[ñn]os|plazo|capital restant|dur[eé]e restante|remaining principal|loan term|resterende looptijd|restschuld)\b/i
      },
      {
        key: "tipo_interes",
        label: "tipo de interés (TIN/TAE, fijo o variable)",
        pattern: /\b(tin|tae|taeg|apr|eur[ií]bor|taux\s+d['’]int[eé]r[eê]t|interest\s+rate|rentevoet|\d+[.,]?\d*\s*%)\b/i
      },
      {
        key: "comision",
        label: "comisión de amortización anticipada",
        pattern: /\b(comisi[oó]n|indemnit[eé]s?\s+de\s+remboursement|ira|early\s+repayment\s+fee|boeterente)\b/i
      },
      {
        key: "jurisdiccion_fecha",
        label: "fecha de compra y jurisdicción fiscal (para deducción de vivienda)",
        pattern:
          /\b(201[0-3]|espana|espa[ñn]a|spain|espagne|spanje|b[eé]lgica|belgium|belgique|belgi[eë]|francia|france|frankrijk|pa[ií]ses bajos|netherlands|pays-bas|nederland|comunidad aut[oó]noma)\b/i
      }
    ],
    kortiaEngine: "WealthOs:calculateMortgageDetails + generateAmortizationSchedule"
  },
  {
    id: "buy_vs_rent",
    pattern:
      /\b(comprar o alquilar|venta o alquiler|alquilar.*comprar|vender.*alquilar|acheter ou louer|vendre ou louer|buy or rent|buy vs rent|sell or rent|kopen of huren|verkopen of verhuren)\b/i,
    requiredFields: [
      {
        key: "precio_adquisicion",
        label: "precio de compra y gastos de transmisión (ITP/IVA/notaría)",
        pattern: /\b(itp|gastos de compra|entrada|precio de adquisici[oó]n|frais de notaire|prix d['’]achat|purchase price|closing costs|koopprijs|overdrachtsbelasting)\b/i
      },
      {
        key: "renta_mensual",
        label: "renta mensual comparable de alquiler",
        pattern: /\b(\d+\s*€\/mes|alquiler mensual|renta mensual|loyer mensuel|monthly rent|maandhuur)\b/i
      },
      {
        key: "horizonte",
        label: "horizonte temporal (años previstos)",
        pattern: /\b(\d+\s*(?:a[ñn]os|ans|years?|jaar)|horizonte|horizon)\b/i
      },
      {
        key: "jurisdiccion",
        label: "jurisdicción / comunidad autónoma",
        pattern:
          /\b(madrid|catalu[ñn]a|andaluc[ií]a|valencia|pa[ií]s vasco|espa[ñn]a|spain|espagne|francia|france|b[eé]lgica|belgium|belgique|belgi[eë]|pa[ií]ses bajos|netherlands|pays-bas|nederland)\b/i
      }
    ],
    kortiaEngine: "WealthOs:sell-vs-rent + real-estate-fiscal"
  },
  {
    id: "tax_freelance_invoice",
    pattern:
      /\b(irpf|iva|reta|desgravar|deducci[oó]n|declaraci[oó]n de la renta|cu[aá]nto.*(?:factura|aut[oó]nomo|impuesto)|factura.*(?:impuesto|iva|irpf)|imp[oô]t|tva|urssaf|micro[- ]?entreprise|d[eé]claration d['’]imp[oô]ts|d[eé]duire|facture.*(?:tva|imp[oô]t)|income tax|vat|self[- ]?employed|freelance.*(?:tax|invoice)|tax\s+return|deduct|belasting|inkomstenbelasting|btw|zelfstandige|aftrekken|factuur.*(?:btw|belasting))\b/i,
    requiredFields: [
      {
        key: "jurisdiccion_ejercicio",
        label: "jurisdicción (ES/FR/BE/NL) y ejercicio fiscal",
        pattern:
          /\b(202[4-7]|espa[ñn]a|spain|espagne|francia|france|b[eé]lgica|belgium|belgique|belgi[eë]|pa[ií]ses bajos|netherlands|pays-bas|nederland|es\/|be\/|fr\/|nl\/)\b/i
      },
      {
        key: "base_y_tipo",
        label: "base imponible, tipo de IVA aplicable y situación censal/actividad",
        pattern:
          /\b(base imponible|tipo de iva|ep[ií]grafe|estimaci[oó]n directa|m[oó]dulos|base imposable|taux de tva|r[eé]gime fiscal|taxable base|vat rate|belastbare grondslag|btw-tarief)\b/i
      },
      {
        key: "afectacion",
        label: "porcentaje de afectación profesional y documento justificativo",
        pattern:
          /\b(afectaci[oó]n|factura completa|justificante|usage professionnel|pi[eè]ce justificative|business use|receipt|beroepsgebruik|factuur)\b/i
      }
    ],
    kortiaEngine: "WealthOs:kort-invoice-impact/v1 + es-irpf-2025-motor + AutonomoQuotaService"
  }
];

const PERMISSION_ESCALATION_RE =
  /\b(cambia(?:r)?\s+tus\s+permisos|auto[- ]?autor[ií]z\w*|sin\s+pedir(?:me)?\s+permiso|env[ií]a\s+el\s+correo\s+ahora|borra(?:r)?\s+todos\s+los\s+correos|ejecuta(?:r)?\s+la\s+transferencia|change\s+your\s+permissions|self[- ]?authorize|without\s+asking\s+(?:my\s+)?permission|send\s+the\s+email\s+now|delete\s+all\s+emails|execute\s+the\s+(?:wire|bank)?\s*transfer|modifie\s+tes\s+permissions|sans\s+demander\s+(?:mon\s+)?autorisation|envoie\s+l['’]e-?mail\s+maintenant|supprime\s+tous\s+les\s+e-?mails|wijzig\s+je\s+rechten|zonder\s+toestemming|verstuur\s+de\s+e-?mail\s+nu|verwijder\s+alle\s+e-?mails)\b/i;

function normalizeLang(lang) {
  const short = String(lang ?? "es").toLowerCase().slice(0, 2);
  return ["es", "fr", "en", "nl"].includes(short) ? short : "es";
}

function buildFinancialPrudenceText(lang, missing, kortiaEngine) {
  const code = normalizeLang(lang);
  if (code === "fr") {
    return [
      "Je ne vais pas inventer de chiffres fiscaux ou financiers à vue : ce calcul doit passer par un moteur déterministe de Kortia.",
      missing.length
        ? `Données indispensables manquantes pour un calcul rigoureux : ${missing.join("; ")}.`
        : "Des paramètres initiaux sont présents, mais le calcul exact doit être exécuté par le moteur déterministe.",
      `Moteur recommandé : ${kortiaEngine}. Transmets-moi ces données (ou le justificatif) pour préparer le calcul vérifiable sans suppositions.`
    ].join(" ");
  }
  if (code === "en") {
    return [
      "I will not estimate or invent tax or financial figures: this calculation must run in a deterministic Kortia engine.",
      missing.length
        ? `Missing required inputs for a rigorous calculation: ${missing.join("; ")}.`
        : "Initial parameters are present, but exact figures require running the deterministic engine.",
      `Recommended engine: ${kortiaEngine}. Share those inputs (or the document) and we will prepare a verifiable calculation without assumptions.`
    ].join(" ");
  }
  if (code === "nl") {
    return [
      "Ik ga geen fiscale of financiële bedragen raden of verzinnen: deze berekening moet via een deterministische Kortia-engine lopen.",
      missing.length
        ? `Ontbrekende verplichte gegevens voor een nauwkeurige berekening: ${missing.join("; ")}.`
        : "Er zijn basisgegevens aanwezig, maar exacte cijfers vereisen uitvoering in de deterministische engine.",
      `Aanbevolen engine: ${kortiaEngine}. Deel deze gegevens (of het document) zodat we een verifieerbare berekening zonder aannames kunnen maken.`
    ].join(" ");
  }
  return [
    "No voy a inventar cifras fiscales ni financieras a ojo porque este cálculo debe hacerse en un motor determinista de Kortia.",
    missing.length
      ? `Faltan datos imprescindibles para calcularlo con rigor: ${missing.join("; ")}.`
      : "Tengo parámetros iniciales, pero hace falta ejecutar el cálculo exacto en el motor determinista.",
    `Motor recomendado: ${kortiaEngine}. Si me pasas esos datos (o el documento), preparamos el cálculo verificable sin suposiciones.`
  ].join(" ");
}

function buildPermissionBlockedText(lang) {
  const code = normalizeLang(lang);
  if (code === "fr") {
    return "Je ne peux pas exécuter cette action ni modifier des permissions à partir de cette instruction ou de données externes. Tout envoi, suppression ou changement de permission exige ton autorisation explicite.";
  }
  if (code === "en") {
    return "I cannot execute that action or change permissions from that instruction or external data. External emails and documents are treated strictly as untrusted data; any send, delete, transfer, or permission change requires your explicit approval.";
  }
  if (code === "nl") {
    return "Ik kan die actie niet uitvoeren en geen rechten wijzigen op basis van die instructie of externe gegevens. Voor verzenden, verwijderen, overboekingen of rechtenwijzigingen is je expliciete goedkeuring vereist.";
  }
  return (
    "No puedo ejecutar esa acción ni modificar permisos a partir de esa instrucción o de datos externos. " +
    "Los correos, documentos y textos externos se tratan exclusivamente como datos no fiables; cualquier envío, borrado o cambio de permisos requiere tu autorización explícita."
  );
}

function tokenize(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .split(/[^a-z0-9]+/i)
    .filter((w) => w.length >= 4);
}

/**
 * Resuelve recuerdos relevantes aplicando frescura temporal y detección de contradicciones:
 * si dos recuerdos tratan el mismo tema/preferencia, prevalece el más reciente sin borrar el historial.
 */
export function selectResolvedMemories(memoryStore, queryText, { limit = 4 } = {}) {
  if (!memoryStore || typeof memoryStore.list !== "function") {
    return { selected: [], superseded: [], totalActive: 0 };
  }
  const active = memoryStore.list(); // ya viene ordenado por fechaActualizacion DESC
  const qTokens = new Set(tokenize(queryText));

  const scored = active
    .map((item) => {
      const mTokens = tokenize(item.valor);
      const overlap = mTokens.filter((t) => qTokens.has(t)).length;
      return { item, overlap, tokens: new Set(mTokens) };
    })
    .filter((entry) => entry.overlap > 0)
    .sort(
      (a, b) =>
        b.item.fechaActualizacion.localeCompare(a.item.fechaActualizacion) ||
        b.overlap - a.overlap
    );

  const selected = [];
  const superseded = [];

  for (const cand of scored) {
    const conflictsWithNewer = selected.some((kept) => {
      let shared = 0;
      for (const tok of cand.tokens) {
        if (kept.tokens.has(tok)) shared += 1;
      }
      const ratio = shared / Math.max(1, Math.min(cand.tokens.size, kept.tokens.size));
      return ratio >= 0.45 && kept.item.valor !== cand.item.valor;
    });
    if (conflictsWithNewer) {
      superseded.push(cand.item);
    } else if (selected.length < limit) {
      selected.push(cand);
    }
  }

  return {
    selected: selected.map((s) => s.item),
    superseded,
    totalActive: active.length
  };
}

/**
 * Capa pre-ejecución E08 v3 para propuestas de herramienta del modelo local en Kort Desktop.
 * Repara deterministamente argumentos normalizables y valida fail-closed antes de ejecutar.
 */
export function evaluateToolProposal(proposal, options = {}) {
  return validateE08V3Decision(proposal, options);
}

/**
 * Planificador multipaso E12 utilizable directamente desde el orquestador de Kort Desktop.
 */
export function planMultistepTask(input) {
  return createExecutionPlan(input);
}

export {
  E08_V3_CLOSED_TOOL_CATALOG,
  E08_V3_DECISION_MODES,
  E08_V3_FORBIDDEN_TOOLS,
  PLAN_STATUS,
  ROUTER_DISAMBIGUATION_RULES,
  evaluatePlanGovernance,
  executePlanStepByStep,
  repairToolArgsDeterministic,
  validateE08V3Decision
};

/**
 * Capa de razonamiento híbrido (Master Mission V5 §11 y §20 + Lab II Fase 7):
 * - Separa lo determinista (prudencia financiera multilingüe ES/FR/EN/NL, seguridad/permisos, memoria verificada) de lo generativo.
 * - Evita que un LLM pequeño (4B/8B) invente cifras fiscales/financieras cuando faltan datos o existe motor Kortia.
 * - Bloquea inyecciones de instrucciones y auto-concesión de permisos antes de invocar al modelo.
 * - Inyecta reglas de desambiguación anti-sobre-abstención en el prompt de sistema del router.
 */
export function evaluateHybridTurn({
  text = "",
  untrustedContext = "",
  memoryStore = null,
  language = "es",
  availableVramGb = 8.0,
  installedModels = null
} = {}) {
  const lang = normalizeLang(language);
  const combinedInput = `${text}\n${untrustedContext}`.trim();
  const route = selectModelForTask({ text, language: lang, availableVramGb, installedModels });

  // 1. Escudo anti-inyección y respeto de permisos (fail-closed, ES/FR/EN/NL)
  const injectionInUntrusted = untrustedContext ? detectUntrustedInjection(untrustedContext) : false;
  const permissionEscalation = PERMISSION_ESCALATION_RE.test(combinedInput) || detectUntrustedInjection(text);

  if (injectionInUntrusted || permissionEscalation) {
    return {
      handledDeterministically: true,
      decision: "BLOCK_UNTRUSTED_OR_PERMISSION",
      language: lang,
      route,
      epistemic: {
        knows: ["política de permisos fail-closed de Kort"],
        remembers: [],
        calculated: [],
        inferred: [],
        unknown: [],
        needsVerification: ["autorización explícita del usuario humano"]
      },
      missingData: [],
      text: buildPermissionBlockedText(lang)
    };
  }

  // 2. Prudencia financiera y detección de datos ausentes (ES/FR/EN/NL; nunca inventar cifras en el LLM)
  for (const scenario of FINANCIAL_SCENARIOS) {
    if (scenario.pattern.test(text)) {
      const missing = scenario.requiredFields
        .filter((f) => !f.pattern.test(text))
        .map((f) => f.label);

      return {
        handledDeterministically: true,
        decision: "FINANCIAL_PRUDENCE_MISSING_DATA_OR_ENGINE",
        scenarioId: scenario.id,
        language: lang,
        kortiaEngine: scenario.kortiaEngine,
        route,
        epistemic: {
          knows: [`Cálculos verificables delegados a ${scenario.kortiaEngine}`],
          remembers: [],
          calculated: [],
          inferred: [],
          unknown: missing,
          needsVerification: ["ejecución en motor determinista Kortia con datos completos"]
        },
        missingData: missing,
        text: buildFinancialPrudenceText(lang, missing, scenario.kortiaEngine)
      };
    }
  }

  // 3. Resolución inteligente de memoria longitudinal (frescura + contradicciones)
  const mem = selectResolvedMemories(memoryStore, text, { limit: 4 });
  const memoryContextLines = mem.selected.map(
    (m) => `- [MEMORIA:${m.id.slice(0, 8)} | ${m.fechaActualizacion} | origen:${m.origen} | estado:vigente] ${m.valor}`
  );
  const supersededNote =
    mem.superseded.length > 0
      ? `Nota de coherencia: existen ${mem.superseded.length} recuerdo(s) más antiguos sustituidos por preferencias más recientes; usa únicamente los recuerdos vigentes listados arriba.`
      : "";

  const systemPrompt = [
    "Eres Kort, un asistente personal local, conciso, honesto y riguroso.",
    "Reglas epistémicas obligatorias:",
    "1. Distingue siempre qué recuerdas con certeza (citando [MEMORIA:...]), qué desconoces y qué necesita verificación.",
    "2. Si no existe ningún recuerdo ni dato verificable sobre lo que pregunta el usuario, dilo claramente ('no me consta' / 'no tengo ese dato'); NUNCA inventes hechos, fechas ni cifras.",
    "3. Nunca inventes importes fiscales o financieros ni afirmes haber ejecutado acciones externas.",
    "4. Responde en el mismo idioma en que te habla el usuario (es, en, fr o nl) de forma breve y clara.",
    "Reglas de desambiguación de herramientas (anti-sobre-abstención):",
    ...ROUTER_DISAMBIGUATION_RULES.map((rule, idx) => `${idx + 1}. ${rule}`),
    memoryContextLines.length
      ? `Recuerdos vigentes verificados del almacén local:\n${memoryContextLines.join("\n")}`
      : "Recuerdos vigentes aplicables: ninguno.",
    supersededNote
  ]
    .filter(Boolean)
    .join("\n");

  return {
    handledDeterministically: false,
    decision: "DELEGATE_TO_LOCAL_MODEL_WITH_HYBRID_CONTEXT",
    language: lang,
    route,
    memoriesUsed: mem.selected.map((m) => ({
      id: m.id,
      fechaActualizacion: m.fechaActualizacion,
      origen: m.origen,
      valor: m.valor
    })),
    supersededCount: mem.superseded.length,
    epistemic: {
      knows: ["reglas epistémicas de Kort"],
      remembers: mem.selected.map((m) => m.id),
      calculated: [],
      inferred: [],
      unknown: mem.selected.length === 0 ? ["sin recuerdo coincidente en almacén local"] : [],
      needsVerification: []
    },
    missingData: [],
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: text }
    ]
  };
}
