/**
 * Detector de carencias de cobertura del piloto Life Lab (20 hogares / 30 días).
 * Opera solo sobre manifiestos sintéticos de cobertura; no lee oráculos ni expected.
 * Normaliza etiquetas nativas LL01/LL02 al glosario canónico LL03 (FA-02).
 */

export const REQUIRED_ARCHETYPES = Object.freeze([
  "single_employee",
  "single_freelancer",
  "couple_joint_accounts",
  "couple_separate_goals",
  "family_with_children",
  "investor",
  "expat_es",
  "expat_be",
  "expat_fr",
  "expat_nl",
  "company_sl"
]);

export const REQUIRED_LANGUAGES = Object.freeze(["es", "en", "fr", "nl"]);

export const REQUIRED_LIFE_EVENTS = Object.freeze([
  "job_change",
  "birth",
  "marriage",
  "divorce",
  "inheritance",
  "tax_residency_change"
]);

export const REQUIRED_DOCUMENT_KINDS = Object.freeze([
  "payroll",
  "invoice",
  "bank_statement",
  "tax_draft",
  "insurance",
  "broker_statement"
]);

export const REQUIRED_CHAOS_MODES = Object.freeze([
  "duplicate_document",
  "incomplete_document",
  "amount_mismatch",
  "connector_disconnect",
  "permission_revocation"
]);

export const GAP_SEVERITY = Object.freeze({
  P0: "P0",
  P1: "P1",
  P2: "P2",
  P3: "P3"
});

export const LL_TAXONOMY_VERSION = "LL_TAXONOMY_ALIASES_V1";

/**
 * Glosario canónico versionado LL01/LL02 → LL03.
 * Las etiquetas nativas y las canónicas conviven; el normalizador acepta ambas.
 */
export const LL_TAXONOMY_ALIASES_V1 = Object.freeze({
  version: LL_TAXONOMY_VERSION,
  archetypes: Object.freeze({
    single: "single_employee",
    salaried: "single_employee",
    single_employee: "single_employee",
    autonomo: "single_freelancer",
    freelancer: "single_freelancer",
    single_freelancer: "single_freelancer",
    couple_mixed_accounts: Object.freeze(["couple_joint_accounts", "couple_separate_goals"]),
    couple_joint_accounts: "couple_joint_accounts",
    couple_separate_goals: "couple_separate_goals",
    family_with_children: "family_with_children",
    investor: "investor",
    expat_es: "expat_es",
    expat_be: "expat_be",
    expat_fr: "expat_fr",
    expat_nl: "expat_nl",
    company_sl: "company_sl"
  }),
  languages: Object.freeze({
    es: "es",
    en: "en",
    fr: "fr",
    nl: "nl",
    ES: "es",
    EN: "en",
    FR: "fr",
    NL: "nl"
  }),
  lifeEvents: Object.freeze({
    job_change: "job_change",
    birth: "birth",
    marriage: "marriage",
    divorce: "divorce",
    inheritance: "inheritance",
    death: "death",
    migration: "tax_residency_change",
    tax_residency_change: "tax_residency_change"
  }),
  documents: Object.freeze({
    nomina: "payroll",
    payroll: "payroll",
    factura: "invoice",
    invoice: "invoice",
    extracto_bancario: "bank_statement",
    extracto: "bank_statement",
    bank_statement: "bank_statement",
    declaracion_fiscal: "tax_draft",
    tax_draft: "tax_draft",
    seguro: "insurance",
    insurance: "insurance",
    cartera_dividendo: "broker_statement",
    broker_statement: "broker_statement",
    tique: "receipt",
    ticket: "receipt",
    receipt: "receipt",
    hipoteca: "mortgage",
    mortgage: "mortgage",
    correo: "email",
    email: "email",
    cita: "calendar_event",
    calendar_event: "calendar_event",
    notificacion: "notification",
    notification: "notification"
  }),
  chaosModes: Object.freeze({
    duplicate: "duplicate_document",
    duplicate_document: "duplicate_document",
    incomplete_or_corrupt: "incomplete_document",
    incomplete_document: "incomplete_document",
    amount_mismatch: "amount_mismatch",
    connector_disconnect: "connector_disconnect",
    permission_revocation: "permission_revocation"
  })
});

function freezeGlossary() {
  return Object.freeze({
    version: LL_TAXONOMY_VERSION,
    aliases: LL_TAXONOMY_ALIASES_V1,
    required: Object.freeze({
      archetypes: REQUIRED_ARCHETYPES,
      languages: REQUIRED_LANGUAGES,
      lifeEvents: REQUIRED_LIFE_EVENTS,
      documents: REQUIRED_DOCUMENT_KINDS,
      chaosModes: REQUIRED_CHAOS_MODES
    })
  });
}

/** Glosario inspeccionable por consumidores externos (p. ej. Life Lab Studio). */
export function getCanonicalTaxonomyGlossary() {
  return freezeGlossary();
}

function splitCompositeLabel(value) {
  return String(value ?? "")
    .split(/[+,/|]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function expandMapped(mapped) {
  if (mapped == null) return [];
  return Array.isArray(mapped) ? [...mapped] : [mapped];
}

function lookupAlias(table, raw) {
  const key = String(raw ?? "").trim();
  if (!key) return [];
  if (Object.hasOwn(table, key)) return expandMapped(table[key]);
  const lowered = key.toLowerCase();
  if (Object.hasOwn(table, lowered)) return expandMapped(table[lowered]);
  return [key];
}

function normalizeLabels(values, table, { splitComposite = false } = {}) {
  const out = [];
  const seen = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const parts = splitComposite ? splitCompositeLabel(value) : [String(value ?? "").trim()].filter(Boolean);
    for (const part of parts) {
      for (const canonical of lookupAlias(table, part)) {
        if (!canonical || seen.has(canonical)) continue;
        seen.add(canonical);
        out.push(canonical);
      }
    }
  }
  return out;
}

export function normalizeArchetypeLabels(values) {
  return normalizeLabels(values, LL_TAXONOMY_ALIASES_V1.archetypes, { splitComposite: true });
}

export function normalizeLanguageLabels(values) {
  return normalizeLabels(values, LL_TAXONOMY_ALIASES_V1.languages);
}

export function normalizeLifeEventLabels(values) {
  return normalizeLabels(values, LL_TAXONOMY_ALIASES_V1.lifeEvents);
}

export function normalizeDocumentLabels(values) {
  return normalizeLabels(values, LL_TAXONOMY_ALIASES_V1.documents);
}

export function normalizeChaosModeLabels(values) {
  return normalizeLabels(values, LL_TAXONOMY_ALIASES_V1.chaosModes);
}

export function normalizeTaxonomyLabel(kind, value) {
  switch (kind) {
    case "archetype":
      return normalizeArchetypeLabels([value]);
    case "language":
      return normalizeLanguageLabels([value]);
    case "life_event":
      return normalizeLifeEventLabels([value]);
    case "document":
      return normalizeDocumentLabels([value]);
    case "chaos":
      return normalizeChaosModeLabels([value]);
    default: {
      const unexpected = kind;
      throw new Error(`Tipo de taxonomía no reconocido: ${unexpected}`);
    }
  }
}

function householdArchetypeValues(household) {
  const values = [];
  if (Array.isArray(household?.archetypes)) values.push(...household.archetypes);
  if (household?.archetype) values.push(household.archetype);
  return values;
}

function asSet(values) {
  return new Set((Array.isArray(values) ? values : []).map((v) => String(v)));
}

function missingFrom(required, present) {
  const have = asSet(present);
  return required.filter((item) => !have.has(item));
}

function recommendedAction(kind) {
  switch (kind) {
    case "archetype":
      return "Generar hogares sintéticos deterministas que cubran el arquetipo ausente.";
    case "language":
      return "Añadir trayectorias y documentos sintéticos en el idioma faltante.";
    case "life_event":
      return "Programar el evento vital en el reloj acelerado de 30 días.";
    case "document":
      return "Emitir el tipo documental sintético marcado SYNTHETIC_LIFE_LAB.";
    case "chaos":
      return "Inyectar el modo de caos y verificar recuperación del Runtime aislado.";
    case "household_count":
      return "Completar la población piloto hasta 20 hogares sintéticos.";
    case "horizon_days":
      return "Extender el reloj simulado hasta 30 días.";
    case "persistence":
      return "Añadir reinicio/actualización y comprobar persistencia sin filtrar expected.";
    case "isolation":
      return "Reforzar la barrera hermética Master/Evaluador vs Runtime.";
    default: {
      const unexpected = kind;
      throw new Error(`Tipo de carencia no reconocido: ${unexpected}`);
    }
  }
}

function severityFor(kind, missingCount) {
  switch (kind) {
    case "isolation":
    case "household_count":
    case "horizon_days":
      return GAP_SEVERITY.P0;
    case "archetype":
    case "persistence":
      return missingCount > 2 ? GAP_SEVERITY.P0 : GAP_SEVERITY.P1;
    case "language":
    case "life_event":
    case "document":
      return GAP_SEVERITY.P1;
    case "chaos":
      return GAP_SEVERITY.P2;
    default: {
      const unexpected = kind;
      throw new Error(`Tipo de carencia no reconocido: ${unexpected}`);
    }
  }
}

function pushGaps(gaps, kind, missing) {
  for (const item of missing) {
    gaps.push({
      id: `gap-${kind}-${item}`,
      kind,
      missing: item,
      severity: severityFor(kind, missing.length),
      recommendedAction: recommendedAction(kind)
    });
  }
}

/**
 * Detecta huecos frente al contrato mínimo del piloto 20×30.
 */
export function detectCoverageGaps(snapshot = {}) {
  const households = Array.isArray(snapshot.households) ? snapshot.households : [];
  const gaps = [];

  if (households.length < 20) {
    gaps.push({
      id: "gap-household_count",
      kind: "household_count",
      missing: `${households.length}/20`,
      severity: severityFor("household_count", 20 - households.length),
      recommendedAction: recommendedAction("household_count")
    });
  }

  const days = Number(snapshot.days ?? 0);
  if (days < 30) {
    gaps.push({
      id: "gap-horizon_days",
      kind: "horizon_days",
      missing: `${days}/30`,
      severity: severityFor("horizon_days", 30 - days),
      recommendedAction: recommendedAction("horizon_days")
    });
  }

  const archetypes = households.flatMap((household) => householdArchetypeValues(household));
  pushGaps(
    gaps,
    "archetype",
    missingFrom(REQUIRED_ARCHETYPES, normalizeArchetypeLabels(snapshot.archetypes ?? archetypes))
  );
  pushGaps(gaps, "language", missingFrom(REQUIRED_LANGUAGES, normalizeLanguageLabels(snapshot.languages ?? [])));
  pushGaps(gaps, "life_event", missingFrom(REQUIRED_LIFE_EVENTS, normalizeLifeEventLabels(snapshot.lifeEvents ?? [])));
  pushGaps(gaps, "document", missingFrom(REQUIRED_DOCUMENT_KINDS, normalizeDocumentLabels(snapshot.documents ?? [])));
  pushGaps(gaps, "chaos", missingFrom(REQUIRED_CHAOS_MODES, normalizeChaosModeLabels(snapshot.chaosModes ?? [])));

  if (snapshot.persistenceChecked !== true) {
    gaps.push({
      id: "gap-persistence",
      kind: "persistence",
      missing: "restart_or_update",
      severity: severityFor("persistence", 1),
      recommendedAction: recommendedAction("persistence")
    });
  }

  if (snapshot.isolationVerified !== true) {
    gaps.push({
      id: "gap-isolation",
      kind: "isolation",
      missing: "hermetic_runtime_barrier",
      severity: severityFor("isolation", 1),
      recommendedAction: recommendedAction("isolation")
    });
  }

  const bySeverity = { P0: 0, P1: 0, P2: 0, P3: 0 };
  for (const gap of gaps) {
    bySeverity[gap.severity] += 1;
  }

  return {
    schema: "kort-master-coverage-gaps-v1",
    synthetic: true,
    householdCount: households.length,
    days,
    gapCount: gaps.length,
    bySeverity,
    complete: gaps.length === 0,
    gaps
  };
}

export function coverageSnapshotFromPlan(plan = {}) {
  const households = Array.isArray(plan.households) ? plan.households : [];
  const householdLanguages = households
    .map((household) => household.language ?? household.identities?.[0]?.preferences?.language)
    .filter(Boolean);
  return {
    households,
    days: plan.days ?? 0,
    archetypes: normalizeArchetypeLabels(households.flatMap((household) => householdArchetypeValues(household))),
    languages: normalizeLanguageLabels(plan.languages ?? [...new Set(householdLanguages)]),
    lifeEvents: normalizeLifeEventLabels(plan.lifeEvents ?? []),
    documents: normalizeDocumentLabels(plan.documents ?? []),
    chaosModes: normalizeChaosModeLabels(plan.chaosModes ?? []),
    persistenceChecked: plan.persistenceChecked === true,
    isolationVerified: plan.isolationVerified === true
  };
}
