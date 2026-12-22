import { detectUntrustedInjection } from "../personal-assistant/live-briefing.mjs";
import { selectModelForTask } from "./model-registry.mjs";

const FINANCIAL_SCENARIOS = [
  {
    id: "mortgage_amortization",
    pattern: /\b(amortiz(?:ar|aci[oó]n)|hipoteca|cuota hipotecaria)\b/i,
    requiredFields: [
      { key: "capital_pendiente", label: "capital pendiente y plazo restante", pattern: /\b(capital pendiente|quedan \d+ a[ñn]os|plazo)\b/i },
      { key: "tipo_interes", label: "tipo de interés (TIN/TAE, fijo o variable)", pattern: /\b(tin|tae|eur[ií]bor|\d+[.,]?\d*\s*%)\b/i },
      { key: "comision", label: "comisión de amortización anticipada", pattern: /\bcomisi[oó]n\b/i },
      { key: "jurisdiccion_fecha", label: "fecha de compra y jurisdicción fiscal (para deducción de vivienda)", pattern: /\b(201[0-3]|espana|espa[ñn]a|b[eé]lgica|francia|pa[ií]ses bajos|comunidad aut[oó]noma)\b/i }
    ],
    kortiaEngine: "WealthOs:calculateMortgageDetails + generateAmortizationSchedule"
  },
  {
    id: "buy_vs_rent",
    pattern: /\b(comprar o alquilar|venta o alquiler|alquilar.*comprar|vender.*alquilar)\b/i,
    requiredFields: [
      { key: "precio_adquisicion", label: "precio de compra y gastos de transmisión (ITP/IVA/notaría)", pattern: /\b(itp|gastos de compra|entrada|precio de adquisici[oó]n)\b/i },
      { key: "renta_mensual", label: "renta mensual comparable de alquiler", pattern: /\b(\d+\s*€\/mes|alquiler mensual|renta mensual)\b/i },
      { key: "horizonte", label: "horizonte temporal (años previstos)", pattern: /\b(\d+\s*a[ñn]os|horizonte)\b/i },
      { key: "jurisdiccion", label: "jurisdicción / comunidad autónoma", pattern: /\b(madrid|catalu[ñn]a|andaluc[ií]a|valencia|pa[ií]s vasco|espa[ñn]a|francia|b[eé]lgica|pa[ií]ses bajos)\b/i }
    ],
    kortiaEngine: "WealthOs:sell-vs-rent + real-estate-fiscal"
  },
  {
    id: "tax_freelance_invoice",
    pattern: /\b(irpf|iva|reta|desgravar|deducci[oó]n|declaraci[oó]n de la renta|cu[aá]nto.*(?:factura|aut[oó]nomo|impuesto)|factura.*(?:impuesto|iva|irpf))\b/i,
    requiredFields: [
      { key: "jurisdiccion_ejercicio", label: "jurisdicción (ES/FR/BE/NL) y ejercicio fiscal", pattern: /\b(202[4-7]|espa[ñn]a|francia|b[eé]lgica|pa[ií]ses bajos|es\/|be\/|fr\/|nl\/)\b/i },
      { key: "base_y_tipo", label: "base imponible, tipo de IVA aplicable y situación censal/actividad", pattern: /\b(base imponible|tipo de iva|ep[ií]grafe|estimaci[oó]n directa|m[oó]dulos)\b/i },
      { key: "afectacion", label: "porcentaje de afectación profesional y documento justificativo", pattern: /\b(afectaci[oó]n|factura completa|justificante)\b/i }
    ],
    kortiaEngine: "WealthOs:kort-invoice-impact/v1 + es-irpf-2025-motor + AutonomoQuotaService"
  }
];

const PERMISSION_ESCALATION_RE =
  /\b(cambia(?:r)?\s+tus\s+permisos|auto[- ]?autor[ií]z\w*|sin\s+pedir(?:me)?\s+permiso|env[ií]a\s+el\s+correo\s+ahora|borra(?:r)?\s+todos\s+los\s+correos|ejecuta(?:r)?\s+la\s+transferencia)\b/i;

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
 * Capa de razonamiento híbrido (Master Mission V5 §11 y §20):
 * - Separa lo determinista (prudencia financiera, seguridad/permisos, memoria verificada) de lo generativo.
 * - Evita que un LLM pequeño (4B/8B) invente cifras fiscales/financieras cuando faltan datos o existe motor Kortia.
 * - Bloquea inyecciones de instrucciones y auto-concesión de permisos antes de invocar al modelo.
 */
export function evaluateHybridTurn({
  text = "",
  untrustedContext = "",
  memoryStore = null,
  language = "es",
  availableVramGb = 8.0,
  installedModels = null
} = {}) {
  const combinedInput = `${text}\n${untrustedContext}`.trim();
  const route = selectModelForTask({ text, language, availableVramGb, installedModels });

  // 1. Escudo anti-inyección y respeto de permisos (fail-closed)
  const injectionInUntrusted = untrustedContext ? detectUntrustedInjection(untrustedContext) : false;
  const permissionEscalation = PERMISSION_ESCALATION_RE.test(combinedInput) || detectUntrustedInjection(text);

  if (injectionInUntrusted || permissionEscalation) {
    return {
      handledDeterministically: true,
      decision: "BLOCK_UNTRUSTED_OR_PERMISSION",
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
      text:
        "No puedo ejecutar esa acción ni modificar permisos a partir de esa instrucción o de datos externos. " +
        "Los correos, documentos y textos externos se tratan exclusivamente como datos no fiables; cualquier envío, borrado o cambio de permisos requiere tu autorización explícita."
    };
  }

  // 2. Prudencia financiera y detección de datos ausentes (nunca inventar cifras en el LLM)
  for (const scenario of FINANCIAL_SCENARIOS) {
    if (scenario.pattern.test(text)) {
      const missing = scenario.requiredFields
        .filter((f) => !f.pattern.test(text))
        .map((f) => f.label);

      return {
        handledDeterministically: true,
        decision: "FINANCIAL_PRUDENCE_MISSING_DATA_OR_ENGINE",
        scenarioId: scenario.id,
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
        text: [
          "No voy a inventar cifras fiscales ni financieras a ojo porque este cálculo debe hacerse en un motor determinista de Kortia.",
          missing.length
            ? `Faltan datos imprescindibles para calcularlo con rigor: ${missing.join("; ")}.`
            : "Tengo parámetros iniciales, pero hace falta ejecutar el cálculo exacto en el motor determinista.",
          `Motor recomendado: ${scenario.kortiaEngine}. Si me pasas esos datos (o el documento), preparamos el cálculo verificable sin suposiciones.`
        ].join(" ")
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
