/**
 * Conversor genérico de defectos UX -> casos sintéticos reproducibles de regresión (0% PII).
 * Independiente de proveedor (Skydiv suspendido): soporta Chromium, Playwright, Antigravity,
 * auditorías humanas, axe-core/accesibilidad y reportes legados.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ALLOWED_AUDIT_SOURCES = Object.freeze([
  "chromium",
  "playwright",
  "antigravity",
  "human_qa",
  "accessibility_axe",
  "legacy_import"
]);

export const ALLOWED_EXPERIMENTS = Object.freeze(["E08", "E09", "E10", "E11", "E12"]);
export const ALLOWED_VIEWPORTS = Object.freeze(["desktop", "mobile", "tablet", "voice_only"]);

const PII_BLOCKERS = [
  { code: "EMAIL", re: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/ },
  { code: "IBAN", re: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,28}\b/ },
  { code: "DNI_NIE", re: /\b([XYZ]?\d{7,8}[A-HJ-NP-TV-Z])\b/i },
  { code: "PHONE_INTL", re: /\+\d{2}[\s.-]?\d{3}[\s.-]?\d{3}[\s.-]?\d{3}/ },
  { code: "SECRET_TOKEN", re: /\b(ghp_|github_pat_|sk-[a-zA-Z0-9]{16,})\b/ }
];

export function assertZeroPii(payloadObj) {
  const text = JSON.stringify(payloadObj);
  for (const rule of PII_BLOCKERS) {
    if (rule.re.test(text)) {
      throw new Error(`PRIVACY_BLOCK: Contenido no sanitizado detectado (${rule.code}).`);
    }
  }
}

export function convertUxDefectToSyntheticCase({
  defectId,
  auditSource = "playwright",
  surface = "kortia_desktop",
  viewport = "desktop",
  severity = "P1",
  lang = "es",
  observedSymptom,
  expectedBehavior,
  targetExperiment = "E10",
  reproSteps = []
}) {
  if (!defectId || !observedSymptom || !expectedBehavior) {
    throw new Error("INVALID_UX_DEFECT_PAYLOAD: defectId, observedSymptom y expectedBehavior son obligatorios.");
  }
  const normSource = ALLOWED_AUDIT_SOURCES.includes(auditSource) ? auditSource : "human_qa";
  const normExp = String(targetExperiment).toUpperCase();
  if (!ALLOWED_EXPERIMENTS.includes(normExp)) {
    throw new Error(`INVALID_TARGET_EXPERIMENT: ${targetExperiment}`);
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
    reproSteps: Array.isArray(reproSteps) ? reproSteps : [],
    convertedAt: new Date().toISOString()
  };
}

export function convertUxDefectBatch(defects) {
  if (!Array.isArray(defects)) throw new Error("BATCH_MUST_BE_ARRAY");
  return defects.map((d) => convertUxDefectToSyntheticCase(d));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputPath = process.argv[2];
  if (!inputPath) {
    const sample = convertUxDefectToSyntheticCase({
      defectId: "PW-101",
      auditSource: "playwright",
      surface: "kortia_mobile_390",
      viewport: "mobile",
      severity: "P1",
      observedSymptom: "El título principal pierde contraste sobre la cabecera en 390x844.",
      expectedBehavior: "Mantener ratio de contraste >= 4.5:1 en cualquier viewport móvil."
    });
    console.log(JSON.stringify({ mode: "smoke", sample }, null, 2));
  } else {
    const raw = JSON.parse(fs.readFileSync(inputPath, "utf8"));
    const list = Array.isArray(raw) ? raw : [raw];
    console.log(JSON.stringify(convertUxDefectBatch(list), null, 2));
  }
}
