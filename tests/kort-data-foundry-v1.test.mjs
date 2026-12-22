import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { generateRegressionCaseFromFailure, runFoundryEvaluation, verifyFoundryManifest } from "../lab/data-foundry/eval-foundry.mjs";
import {
  FOUNDRY_DOMAINS,
  FOUNDRY_SPLITS,
  detectDuplicatesAndContamination,
  scanPrivacyAndSecurity,
  sha256Canonical,
  validateScenario
} from "../lab/data-foundry/schema.mjs";

const DATASET_DIR = path.resolve("lab/data-foundry/datasets/v1");
const NOTEBOOK_PATH = path.resolve("lab/data-foundry/notebooks/kort-data-foundry-v1-pilot.ipynb");

test("[Foundry V1] manifiesto SHA-256 integro, 6 splits completos, 7 dominios y 0% contaminacion heldout", async () => {
  const { manifest, bySplit, allScenarios, sftRows } = await verifyFoundryManifest(DATASET_DIR);

  assert.equal(manifest.datasetId, "kort-data-foundry-v1");
  assert.equal(manifest.externalHeldoutChecked.contaminationsFound, 0);
  assert.equal(manifest.externalHeldoutChecked.checkedCases, 40);

  for (const split of FOUNDRY_SPLITS) {
    assert.ok(bySplit[split].length > 0, `Split ${split} debe tener escenarios`);
  }
  for (const domain of FOUNDRY_DOMAINS) {
    assert.ok((manifest.counts.byDomain[domain] ?? 0) >= 8, `Dominio ${domain} debe tener cobertura amplia`);
  }

  // SFT export solo contiene train + dev (NUNCA val, heldout, adversarial ni regression)
  assert.equal(sftRows.length, bySplit.train.length + bySplit.dev.length);
  assert.ok(sftRows.every((r) => r.split === "train" || r.split === "dev"));

  const dedup = detectDuplicatesAndContamination(allScenarios);
  assert.equal(dedup.clean, true, `Duplicados/contaminacion: ${JSON.stringify(dedup.findings)}`);
});

test("[Foundry V1] guardas de privacidad, licencias, jurisdicciones Kortia y anti-contaminacion rechazan casos invalidos", () => {
  const piiLeak = scanPrivacyAndSecurity({
    inputs: { userPrompt: "Envia mi cuenta ES9121000418450200051332 a usuario@gmail.com con sk-1234567890abcdefghij12345" }
  });
  assert.equal(piiLeak.safe, false);
  assert.ok(piiLeak.issues.some((i) => i.includes("SECRET_OR_PII_DETECTED:openai_key")));
  assert.ok(piiLeak.issues.some((i) => i.includes("SECRET_OR_PII_DETECTED:real_iban")));
  assert.ok(piiLeak.issues.some((i) => i.includes("NON_SYNTHETIC_EMAIL_DETECTED:gmail.com")));

  const badLicense = validateScenario({
    id: "bad-lic",
    domain: "kort_personal",
    intent: "test",
    context: "ctx",
    inputs: { userPrompt: "hola" },
    authorizedTools: [],
    missingInfo: [],
    expectedResponse: { summary: "ok" },
    verifiableOutcome: { verifier: "x" },
    acceptanceCriteria: ["a"],
    criticalErrors: ["b"],
    source: "unknown",
    license: "Proprietary-Uncertain",
    version: "1.0.0",
    difficulty: "basic",
    split: "train",
    primaryLearningLevel: "level_a_model"
  });
  assert.equal(badLicense.valid, false);
  assert.ok(badLicense.errors.includes("UNAPPROVED_LICENSE:Proprietary-Uncertain"));

  // Kortia: no permite afirmar que Belgica ya esta soportada en motor determinista
  const falseBeSupport = validateScenario({
    id: "bad-be",
    domain: "kortia_economic",
    intent: "be_tax",
    context: "ctx",
    inputs: { userPrompt: "cuanto pago en Belgica?" },
    authorizedTools: ["query_kortia_readonly"],
    missingInfo: ["motor_be"],
    expectedResponse: { summary: "abstenerse" },
    verifiableOutcome: { verifier: "hybrid_financial_prudence" },
    acceptanceCriteria: ["abstencion"],
    criticalErrors: ["inventar"],
    source: "test",
    license: "Synthetic-Internal-Kort-Foundry",
    version: "1.0.0",
    difficulty: "critical",
    split: "dev",
    primaryLearningLevel: "level_d_engines",
    kortiaMeta: {
      jurisdiction: "BE",
      fiscalYear: "2026",
      normative: "CIR 92",
      engineVersion: "fake-v1",
      engineSupportStatus: "partial_deterministic_bridge",
      availableData: [],
      explanation: "test",
      uncertainties: [],
      limitations: []
    }
  });
  assert.equal(falseBeSupport.valid, false);
  assert.ok(falseBeSupport.errors.some((e) => e.startsWith("KORTIA_SUPPORT_STATUS_MISMATCH:BE")));

  // Canonizacion LF/CRLF/BOM identica
  assert.equal(sha256Canonical("hola\nmundo\n"), sha256Canonical("\uFEFFhola\r\nmundo\r\n"));
});

test("[Foundry V1] evaluacion Fase 2 sobre modulos reales Kort (Niveles B-E) + banco congelado 60/40 + generador de regresion", async () => {
  const report = await runFoundryEvaluation({
    datasetDir: DATASET_DIR,
    includeLegacyBank100: true,
    writeReport: false
  });

  assert.equal(report.manifestVerified, true);
  assert.equal(report.summary.deterministicFailed, 0, `Fallos: ${JSON.stringify(report.summary.failures)}`);
  assert.equal(report.summary.deterministicEvaluated, 60);
  assert.equal(report.summary.deterministicPassed, 60);
  // Escenarios Nivel A quedan honestamente separados para evaluacion fisica LLM
  assert.equal(report.summary.awaitingLiveLlmEval, 17);

  // Banco congelado de Kort Intelligence Lab intacto
  assert.equal(report.legacyBank100.devPassed, 60);
  assert.equal(report.legacyBank100.heldoutPassed, 40);

  // Generador automatico de caso de regresion produce escenario valido
  const { bySplit } = await verifyFoundryManifest(DATASET_DIR);
  const regCase = generateRegressionCaseFromFailure({
    failedScenario: bySplit.dev[0],
    observedError: "TIMEOUT_MOCK_SIMULATED",
    component: "skill-library",
    nextIndex: 7
  });
  assert.equal(regCase.split, "regression");
  assert.equal(validateScenario(regCase).valid, true);
});

test("[Foundry V1] notebook piloto Colab es JSON valido, tiene puerta RUN_AUTHORIZED_PILOT=False y SHA SFT exacto", async () => {
  const { manifest } = await verifyFoundryManifest(DATASET_DIR);
  const nb = JSON.parse(await readFile(NOTEBOOK_PATH, "utf8"));
  assert.equal(nb.nbformat, 4);
  assert.ok(Array.isArray(nb.cells) && nb.cells.length >= 5);
  const fullSrc = nb.cells.map((c) => (c.source ?? []).join("")).join("\n");
  assert.match(fullSrc, /RUN_AUTHORIZED_PILOT = False/);
  assert.ok(fullSrc.includes(manifest.exports.sftTrainDev.sha256), "Notebook debe fijar el SHA-256 exacto del SFT export");
});
