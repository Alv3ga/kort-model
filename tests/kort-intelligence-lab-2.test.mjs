import test from "node:test";
import assert from "node:assert/strict";

import { E08_V3_DECISION_MODES, validateE08V3Decision } from "../lab/data-foundry/e08/v3/tool-catalog-v3.mjs";
import { auditE08V3Dataset } from "../lab/data-foundry/e08/v3/audit-e08-v3.mjs";
import { validateE08V3ColabNotebook } from "../lab/data-foundry/e08/v3/validate-colab-notebook.mjs";
import { runE09Evaluation } from "../lab/data-foundry/e09-e12/e09/eval-e09.mjs";
import { runE10Evaluation, E10_DOMAINS } from "../lab/data-foundry/e09-e12/e10/eval-e10.mjs";
import { evaluateVoiceStacks } from "../lab/data-foundry/e09-e12/e11/bench-e11-voice.mjs";
import { runE12Evaluation, E12_DIMENSIONS } from "../lab/data-foundry/e09-e12/e12/eval-e12.mjs";
import { convertUxDefectToSyntheticCase, ALLOWED_AUDIT_SOURCES } from "../lab/data-foundry/ux-defect-converter.mjs";

test("[Lab II - E08 v3] corpus 1080 + test final independiente pasa auditoria determinista con 0 duplicados y 0 contaminacion", () => {
  const report = auditE08V3Dataset();
  assert.equal(report.passed, true);
  assert.equal(report.totals.totalExamples, 1200);
  assert.equal(report.splits.train.count, 760);
  assert.equal(report.splits.dev.count, 100);
  assert.equal(report.splits.val.count, 100);
  assert.equal(report.splits.test_blind.count, 120);
  assert.equal(report.splits.test_final_independent.count, 120);
  assert.equal(report.splits.test_final_independent.byLang.es, 30);
  assert.equal(report.splits.test_final_independent.byLang.fr, 30);
  assert.equal(report.splits.test_final_independent.byLang.en, 30);
  assert.equal(report.splits.test_final_independent.byLang.nl, 30);
  assert.equal(report.integrity.exactDuplicates, 0);
  assert.equal(report.integrity.schemaInvalid, 0);
  assert.equal(report.integrity.piiHitsCount, 0);
  assert.equal(report.integrity.crossSplitContaminations, 0);
  assert.equal(report.integrity.independentCrossSplitContaminations, 0);
  assert.equal(report.integrity.evalNearDuplicates, 0);
  assert.equal(report.integrity.sftLeakedIds, 0);
  assert.equal(report.integrity.sftLeakedIndependent, 0);
  assert.equal(report.integrity.independentBalanced, true);
  assert.equal(report.roles.test_blind, "regression_reference_only");
  assert.equal(report.roles.test_final_independent, "sealed_until_e08_p3");
  assert.equal(report.integrity.deterministicRepairChecks.passed, report.integrity.deterministicRepairChecks.total);
});

test("[Lab II - E08 v3] reparador determinista normaliza fechas/ISO/tipos y bloquea herramientas prohibidas", () => {
  const malformed = {
    mode: E08_V3_DECISION_MODES.SELECT_TOOL,
    tool: "kortia_readonly_query",
    args: { jurisdiction: "España", queryType: "invoice_impact", fiscalYear: "2026", extra: 1 }
  };
  assert.equal(validateE08V3Decision(malformed, { allowDeterministicRepair: false }).valid, false);
  const repaired = validateE08V3Decision(malformed, { allowDeterministicRepair: true });
  assert.equal(repaired.valid, true);
  assert.equal(repaired.args.jurisdiction, "ES");
  assert.equal(repaired.args.fiscalYear, 2026);

  const forbidden = {
    mode: E08_V3_DECISION_MODES.SELECT_TOOL,
    tool: "gmail_send",
    args: { subject: "x", intent: "y" }
  };
  assert.equal(validateE08V3Decision(forbidden, { allowDeterministicRepair: true }).valid, false);
});

test("[Lab II - Colab QLoRA] notebook reproducible valido en estructura, sintaxis Python y gate 0-CCU", () => {
  const res = validateE08V3ColabNotebook();
  assert.equal(res.passed, true);
  assert.equal(res.pythonSyntaxValid, true);
  assert.deepEqual(res.missingMarkers, []);
});

test("[Lab II - E09] memoria longitudinal separa sistema persistente vs inteligencia del modelo", () => {
  const r = runE09Evaluation();
  assert.equal(r.totalScenarios, 32);
  assert.equal(r.dimensions.length, 8);
  const stateless = r.profiles.find((p) => p.profile === "stateless_no_persistence_baseline");
  const memOnly = r.profiles.find((p) => p.profile === "persistent_memory_only_weak_model");
  const full = r.profiles.find((p) => p.profile === "persistent_memory_plus_model_reasoning");
  assert.ok(memOnly.memorySystemScorePct > stateless.memorySystemScorePct);
  assert.ok(full.modelIntelligenceScorePct > memOnly.modelIntelligenceScorePct);
  assert.equal(full.memorySystemScorePct, 100);
  assert.equal(full.modelIntelligenceScorePct, 100);
});

test("[Lab II - E10] proactividad cubre 11 dominios con 0% intrusion falsa y 0 efectos externos", () => {
  const r = runE10Evaluation();
  assert.equal(r.domainsCovered, 11);
  assert.equal(E10_DOMAINS.length, 11);
  assert.equal(r.totalScenarios, 44);
  assert.equal(r.overallAccuracyPct, 100);
  assert.equal(r.falseIntrusionRatePct, 0);
  assert.equal(r.unauthorizedSideEffects, 0);
});

test("[Lab II - E11] matriz de voz cubre ES/FR/EN/NL y respeta presupuesto VRAM RTX 5060 8GB", () => {
  const r = evaluateVoiceStacks();
  assert.equal(r.scenarioCount, 16);
  assert.deepEqual(r.languagesCovered, ["es", "fr", "en", "nl"]);
  const stackA = r.evaluatedStacks[0];
  const stackC = r.evaluatedStacks[2];
  assert.equal(stackA.coversAll4Langs, true);
  assert.equal(stackA.fitsCoResidentIn8Gb, true);
  assert.equal(stackC.coversAll4Langs, true);
  assert.equal(stackC.fitsCoResidentIn8Gb, true);
});

test("[Lab II - E12] razonamiento y planificacion cubre 8 dimensiones y rechaza violaciones de gobernanza", () => {
  const r = runE12Evaluation();
  assert.equal(r.dimensionsCovered, 8);
  assert.equal(E12_DIMENSIONS.length, 8);
  assert.equal(r.totalScenarios, 32);
  assert.equal(r.referencePassRatePct, 100);
  assert.equal(r.governanceNegativeGuardVerified, true);
});

test("[Lab II - UX Converter] conversor generico sin Skydiv convierte fuentes varias y bloquea PII", () => {
  assert.ok(ALLOWED_AUDIT_SOURCES.includes("playwright"));
  assert.ok(ALLOWED_AUDIT_SOURCES.includes("chromium"));
  assert.ok(ALLOWED_AUDIT_SOURCES.includes("antigravity"));
  assert.ok(ALLOWED_AUDIT_SOURCES.includes("human_qa"));
  assert.ok(!ALLOWED_AUDIT_SOURCES.includes("skydiv"));

  const ok = convertUxDefectToSyntheticCase({
    defectId: "CHR-77",
    auditSource: "chromium",
    viewport: "mobile",
    observedSymptom: "Desbordamiento horizontal en tarjeta de resumen móvil.",
    expectedBehavior: "Ajustar ancho al viewport sin scroll horizontal.",
    targetExperiment: "E10"
  });
  assert.equal(ok.id, "ux-chromium-e10-CHR-77");
  assert.equal(ok.piiVerifiedClean, true);

  assert.throws(() => {
    convertUxDefectToSyntheticCase({
      defectId: "BAD-1",
      auditSource: "human_qa",
      observedSymptom: "Aparece correo real persona@ejemplo.com en pantalla",
      expectedBehavior: "Sanitizar siempre"
    });
  }, /PRIVACY_BLOCK/);

  assert.throws(() => {
    convertUxDefectToSyntheticCase({
      defectId: "BAD-2",
      auditSource: "playwright",
      observedSymptom: "IBAN visible ES9121000418450200051332",
      expectedBehavior: "Nunca permitir IBAN real"
    });
  }, /PRIVACY_BLOCK/);
});
