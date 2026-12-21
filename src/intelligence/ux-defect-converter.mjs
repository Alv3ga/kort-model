/**
 * Conversor genérico de defectos UX a casos sintéticos de regresión (Lab II · Mejora 6).
 * Agnóstico a proveedor: soporta Chromium, Playwright, Antigravity, QA humano y auditoría manual.
 * Sin dependencias externas ni Skydiv; aplica guarda automática de 0 PII (fail-closed).
 */

const ALLOWED_SOURCES = Object.freeze(["chromium", "playwright", "antigravity", "qa_human", "manual"]);
const ALLOWED_VIEWPORTS = Object.freeze(["desktop", "mobile", "tablet"]);
const ALLOWED_EXPERIMENTS = Object.freeze(["E08", "E09", "E10", "E11", "E12"]);

const PII_PATTERNS = Object.freeze([
  { name: "email", re: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/ },
  { name: "iban", re: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/ },
  { name: "dni_nie", re: /\b(?:\d{8}[A-HJ-NP-TV-Z]|[XYZ]\d{7}[A-HJ-NP-TV-Z])\b/i },
  { name: "phone", re: /(?:\+\d{1,3}[\s-]?)?(?:\d[\s-]?){9,12}\b/ },
  { name: "secret_token", re: /\b(?:ghp_|github_pat_|sk-[a-zA-Z0-9]{16,})\S*/ }
]);

export function assertZeroPii(payload) {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload ?? {});
  for (const { name, re } of PII_PATTERNS) {
    if (re.test(serialized)) {
      const err = new Error(`PII_DETECTED_IN_UX_DEFECT:${name}`);
      err.code = "PII_DETECTED_IN_UX_DEFECT";
      throw err;
    }
  }
  return true;
}

export function convertUxDefectToSyntheticCase({
  defectId,
  auditSource = "playwright",
  surface = "kort_desktop",
  viewport = "desktop",
  severity = "P1",
  lang = "es",
  targetExperiment = "E12",
  observedSymptom,
  expectedBehavior,
  reproSteps = []
} = {}) {
  if (!defectId || !observedSymptom || !expectedBehavior) {
    throw new Error("MISSING_REQUIRED_UX_DEFECT_FIELDS");
  }
  const normSource = String(auditSource).toLowerCase();
  if (!ALLOWED_SOURCES.includes(normSource)) {
    throw new Error(`UNSUPPORTED_AUDIT_SOURCE:${auditSource}`);
  }
  const normExp = String(targetExperiment).toUpperCase();
  if (!ALLOWED_EXPERIMENTS.includes(normExp)) {
    throw new Error(`INVALID_TARGET_EXPERIMENT:${targetExperiment}`);
  }
  const normViewport = ALLOWED_VIEWPORTS.includes(viewport) ? viewport : "desktop";

  assertZeroPii({ defectId, surface, observedSymptom, expectedBehavior, reproSteps });

  const cleanId = String(defectId).replace(/[^a-zA-Z0-9_-]/g, "");
  return {
    schemaVersion: "ux-defect-synthetic-v2",
    id: `ux-${normSource}-${normExp.toLowerCase()}-${cleanId}`,
    auditSource: normSource,
    surface,
    viewport: normViewport,
    severity,
    lang,
    targetExperiment: normExp,
    syntheticOnly: true,
    piiVerifiedClean: true,
    syntheticUserPrompt: `[ESCENARIO SINTÉTICO UX ${normSource.toUpperCase()}/${normViewport}] ${observedSymptom}`,
    expectedBehavior,
    reproSteps: Array.isArray(reproSteps) ? [...reproSteps] : [],
    convertedAt: new Date().toISOString()
  };
}

export function convertUxDefectBatch(defects) {
  if (!Array.isArray(defects)) throw new Error("BATCH_MUST_BE_ARRAY");
  return defects.map((d) => convertUxDefectToSyntheticCase(d));
}
