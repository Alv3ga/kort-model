import { createHash } from "node:crypto";
import { normalizeArchetypeLabels } from "./coverage-gap-detector.mjs";

/**
 * Serializador determinista del sobre `ll05.lifelab.exchange.v1`.
 * Emite JSON sintético para Founder LL05. No incluye PII, secretos ni saldos reales.
 */

export const LL05_SCHEMA_VERSION = "ll05.lifelab.exchange.v1";
export const LL05_PRODUCER = "kort-model.ll03";
export const LL05_SYNTHETIC_MARKER = "SYNTHETIC_LIFE_LAB";

export const LL05_BLOCKING_METRIC_KEYS = Object.freeze([
  "persistence_ok",
  "isolation_ok",
  "privacy_ok",
  "engine_accuracy_ok",
  "mobile_journey_ok",
  "desktop_journey_ok",
  "isolation_no_leak"
]);

const FORBIDDEN_KEY_RE =
  /^(email|e_mail|phone|telefono|nif|dni|nie|iban|ssn|passport|real_name|full_name|ccu_balance|account_balance|real_ccu|saldo_ccu|saldo_real|colab_balance|secret|password|token|api_key)$/i;

function failClosed(message) {
  throw new Error(`${message} (fail-closed)`);
}

function canonicalValue(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalValue);
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    sorted[key] = canonicalValue(value[key]);
  }
  return sorted;
}

export function canonicalDumps(payload) {
  return JSON.stringify(canonicalValue(payload));
}

export function sha256Hex(payload) {
  return createHash("sha256").update(canonicalDumps(payload), "utf8").digest("hex");
}

function walkForbidden(value, path = "$") {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkForbidden(item, `${path}[${index}]`));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEY_RE.test(String(key).trim())) {
      failClosed(`Campo prohibido en el sobre LL05: ${path}.${key}`);
    }
    walkForbidden(child, `${path}.${key}`);
  }
}

function requireSha(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(text)) {
    failClosed("product_sha debe ser un SHA git de 40 hex");
  }
  return text;
}

function requireId(value, fieldName) {
  const text = String(value ?? "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(text)) {
    failClosed(`${fieldName} mal formado`);
  }
  return text;
}

function boolMetric(source, keys, fallback) {
  for (const key of keys) {
    if (typeof source?.[key] === "boolean") return source[key];
  }
  return fallback;
}

function householdMetrics(household, defaults) {
  const source = household?.metrics && typeof household.metrics === "object" ? household.metrics : household;
  const isolationOk = boolMetric(source, ["isolation_ok", "isolation_no_leak"], defaults.isolation_ok);
  const isolationNoLeak = boolMetric(source, ["isolation_no_leak", "isolation_ok"], isolationOk);
  return {
    persistence_ok: boolMetric(source, ["persistence_ok"], defaults.persistence_ok),
    isolation_ok: isolationOk && isolationNoLeak,
    privacy_ok: boolMetric(source, ["privacy_ok"], defaults.privacy_ok),
    engine_accuracy_ok: boolMetric(source, ["engine_accuracy_ok"], defaults.engine_accuracy_ok),
    mobile_journey_ok: boolMetric(source, ["mobile_journey_ok"], defaults.mobile_journey_ok),
    desktop_journey_ok: boolMetric(source, ["desktop_journey_ok"], defaults.desktop_journey_ok),
    isolation_no_leak: isolationNoLeak
  };
}

function primaryArchetype(household) {
  const native = [
    ...(Array.isArray(household?.archetypes) ? household.archetypes : []),
    household?.archetype
  ].filter(Boolean);
  const canonical = normalizeArchetypeLabels(native);
  return canonical[0] ?? String(household?.archetype ?? "single_employee");
}

function normalizeHousehold(household, index, defaults) {
  if (!household || typeof household !== "object") {
    failClosed(`Hogar inválido en índice ${index}`);
  }
  const householdId = requireId(household.household_id ?? household.id, `households[${index}].household_id`);
  const marker = household.synthetic_marker ?? household.syntheticMarker ?? household.marker ?? LL05_SYNTHETIC_MARKER;
  if (marker !== LL05_SYNTHETIC_MARKER) {
    failClosed(`households[${index}] sin marca ${LL05_SYNTHETIC_MARKER}`);
  }
  if (household.pii === true) {
    failClosed(`households[${index}] declara PII`);
  }
  const metrics = householdMetrics(household, defaults);
  return {
    household_id: householdId,
    archetype: primaryArchetype(household),
    synthetic_marker: LL05_SYNTHETIC_MARKER,
    metrics,
    isolation_no_leak: metrics.isolation_no_leak
  };
}

function normalizeDefect(defect, index) {
  if (!defect || typeof defect !== "object") {
    failClosed(`Defecto inválido en índice ${index}`);
  }
  const defectId = requireId(defect.defect_id ?? defect.id, `defects[${index}].defect_id`);
  return {
    defect_id: defectId,
    title: String(defect.title ?? `Defecto sintético ${defectId}`),
    invariant: String(defect.invariant ?? "functional"),
    impact: String(defect.impact ?? "minor"),
    reproducible: defect.reproducible === true,
    declared_severity: defect.declared_severity ?? defect.severity ?? null,
    journey: defect.journey ?? null,
    seed: Number.isInteger(defect.seed) ? defect.seed : null,
    trajectory: Array.isArray(defect.trajectory) ? defect.trajectory.map((step) => String(step)) : null,
    synthetic_artifact: defect.synthetic_artifact ?? null,
    assertion: defect.assertion ?? null,
    wealthos_defect_id: defect.wealthos_defect_id ?? null
  };
}

function defaultMetrics({ isolationVerified, persistenceChecked }) {
  return {
    persistence_ok: persistenceChecked === true,
    isolation_ok: isolationVerified === true,
    privacy_ok: true,
    engine_accuracy_ok: true,
    mobile_journey_ok: true,
    desktop_journey_ok: true,
    isolation_no_leak: isolationVerified === true
  };
}

/**
 * Emite un sobre determinista `ll05.lifelab.exchange.v1` desde un plan LL03
 * o desde hogares/defectos explícitos.
 */
export function toLl05ExchangeEnvelope({
  plan = null,
  households = null,
  defects = [],
  seed = null,
  days = null,
  runId = null,
  kortiaVersion = "ll03-kort-master-pilot",
  producer = LL05_PRODUCER,
  productSha,
  isolationVerified = null,
  persistenceChecked = null,
  evidenceLevel = "TESTED"
} = {}) {
  const resolvedHouseholds = Array.isArray(households)
    ? households
    : Array.isArray(plan?.households)
      ? plan.households
      : null;
  if (!resolvedHouseholds || resolvedHouseholds.length === 0) {
    failClosed("toLl05ExchangeEnvelope requiere households[] sintéticos");
  }

  const isolationOk =
    isolationVerified ?? plan?.isolationVerified ?? plan?.coverage?.complete ?? false;
  const persistenceOk = persistenceChecked ?? plan?.persistenceChecked ?? false;
  const defaults = defaultMetrics({
    isolationVerified: isolationOk === true,
    persistenceChecked: persistenceOk === true
  });

  const serializedHouseholds = resolvedHouseholds
    .map((household, index) => normalizeHousehold(household, index, defaults))
    .sort((a, b) => a.household_id.localeCompare(b.household_id));

  const serializedDefects = (Array.isArray(defects) ? defects : plan?.defects ?? []).map(normalizeDefect);
  const resolvedSeed = Number.isInteger(seed)
    ? seed
    : Number.isInteger(plan?.seed)
      ? plan.seed
      : 20261221;
  const resolvedDays = Number.isInteger(days)
    ? days
    : Number.isInteger(plan?.days)
      ? plan.days
      : 30;
  const resolvedRunId = requireId(runId ?? `LL03-RUN-${resolvedSeed}`, "run_id");
  const resolvedSha = requireSha(productSha);
  const resolvedVersion = String(kortiaVersion ?? "").trim();
  if (!resolvedVersion) failClosed("kortia_version requerido");
  const resolvedProducer = String(producer ?? LL05_PRODUCER).trim();
  if (!resolvedProducer) failClosed("producer requerido");

  const population = {
    seed: resolvedSeed,
    household_count: serializedHouseholds.length,
    simulated_days: resolvedDays,
    households: serializedHouseholds
  };

  const evidenceBody = {
    claimed_level: String(evidenceLevel ?? "TESTED"),
    dimensions: {
      CODE_EXISTS: true,
      TESTED: evidenceLevel === "TESTED" || evidenceLevel === "RUNTIME_PROVEN" || evidenceLevel === "USER_WORKFLOW_PROVEN",
      RUNTIME_PROVEN: evidenceLevel === "RUNTIME_PROVEN" || evidenceLevel === "USER_WORKFLOW_PROVEN",
      USER_WORKFLOW_PROVEN: evidenceLevel === "USER_WORKFLOW_PROVEN"
    }
  };

  const envelope = {
    schema_version: LL05_SCHEMA_VERSION,
    producer: resolvedProducer,
    synthetic_only: true,
    synthetic_marker: LL05_SYNTHETIC_MARKER,
    pii_present: false,
    run_id: resolvedRunId,
    kortia_version: resolvedVersion,
    product_sha: resolvedSha,
    population,
    households: serializedHouseholds,
    defects: serializedDefects,
    evidence: {
      ...evidenceBody,
      hashes: {
        population: sha256Hex(population),
        households: sha256Hex(serializedHouseholds),
        defects: sha256Hex(serializedDefects),
        metrics: sha256Hex(serializedHouseholds.map((item) => item.metrics))
      }
    }
  };

  envelope.evidence.hashes.envelope = sha256Hex({
    schema_version: envelope.schema_version,
    producer: envelope.producer,
    synthetic_only: envelope.synthetic_only,
    synthetic_marker: envelope.synthetic_marker,
    pii_present: envelope.pii_present,
    run_id: envelope.run_id,
    kortia_version: envelope.kortia_version,
    product_sha: envelope.product_sha,
    population: envelope.population,
    households: envelope.households,
    defects: envelope.defects,
    evidence: evidenceBody
  });

  walkForbidden(envelope);
  return envelope;
}

export function serializeLl05ExchangeEnvelope(input) {
  return canonicalDumps(toLl05ExchangeEnvelope(input));
}
