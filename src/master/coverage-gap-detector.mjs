/**
 * Detector de carencias de cobertura del piloto Life Lab (20 hogares / 30 días).
 * Opera solo sobre manifiestos sintéticos de cobertura; no lee oráculos ni expected.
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

  const archetypes = households.map((h) => h.archetype).filter(Boolean);
  pushGaps(gaps, "archetype", missingFrom(REQUIRED_ARCHETYPES, snapshot.archetypes ?? archetypes));
  pushGaps(gaps, "language", missingFrom(REQUIRED_LANGUAGES, snapshot.languages ?? []));
  pushGaps(gaps, "life_event", missingFrom(REQUIRED_LIFE_EVENTS, snapshot.lifeEvents ?? []));
  pushGaps(gaps, "document", missingFrom(REQUIRED_DOCUMENT_KINDS, snapshot.documents ?? []));
  pushGaps(gaps, "chaos", missingFrom(REQUIRED_CHAOS_MODES, snapshot.chaosModes ?? []));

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
  return {
    households,
    days: plan.days ?? 0,
    archetypes: households.map((h) => h.archetype),
    languages: plan.languages ?? [...new Set(households.map((h) => h.language).filter(Boolean))],
    lifeEvents: plan.lifeEvents ?? [],
    documents: plan.documents ?? [],
    chaosModes: plan.chaosModes ?? [],
    persistenceChecked: plan.persistenceChecked === true,
    isolationVerified: plan.isolationVerified === true
  };
}
