import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanPrivacyAndSecurity } from "../lab/data-foundry/schema.mjs";
import { validateE08V3Decision } from "../lab/data-foundry/e08/v3/tool-catalog-v3.mjs";
import { createFinanceBrief } from "../src/finance-brief.mjs";
import { classifyDocumentType } from "../src/intelligence/document-intelligence.mjs";
import { buildSyntheticPilotHouseholds } from "../src/master/experiment-planner.mjs";
import { DETERMINISTIC_ENGINE_ID, selectEngineForTask } from "../src/master/dynamic-engine-registry.mjs";
import {
  ACTIVE_SPECIALIST_IDS,
  DOMAIN_STATUS,
  GENERATIVE_ALLOWED_ROLES,
  LL20_DOCUMENT_JURISDICTIONS,
  LL20_EOS_TOKEN,
  LL20_FOUNDER_GATE,
  LL20_SPLITS,
  LL20_SYNTHETIC_MARKER,
  ROADMAP_DEFERRED_DOMAIN_IDS,
  SPECIALIST_DOMAIN_IDS,
  TAX_FINANCE_GENERATIVE_INVARIANT,
  TRAINING_DECISIONS,
  assertCatalogCoverage,
  assertDisjointDatasetRecords,
  assertDisjointHouseholdSplits,
  assertPilotTrainingPolicy,
  assertTaxFinanceGenerativeInvariant,
  evaluateTrainingJustification,
  generateAllSpecialistDatasets,
  generateDomainDataset,
  listActiveSpecialistDomains,
  listRoadmapDeferredDomains,
  listSpecialistDomains,
  routeNumericCalculation,
  validateAssistantTarget,
  verifyGeneratedDataset,
  writeDomainDataset
} from "../src/specialist-factory/index.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEALED_FINAL = "lab/data-foundry/e08/datasets/v3/test_final_independent.jsonl";

test("[LL20] el catálogo activa 2 especialidades y deja 6 en roadmap_deferred", async () => {
  assert.equal(assertCatalogCoverage(), true);
  assert.deepEqual([...ACTIVE_SPECIALIST_IDS], [
    "compact_multilingual_tool_calling",
    "multilingual_document_extraction"
  ]);
  assert.deepEqual([...ROADMAP_DEFERRED_DOMAIN_IDS], [
    "memory",
    "planning",
    "tax",
    "finance",
    "proactivity",
    "governed_desktop_control"
  ]);
  assert.equal(listSpecialistDomains().length, 8);
  assert.equal(listActiveSpecialistDomains().length, 2);
  assert.equal(listRoadmapDeferredDomains().length, 6);

  for (const domain of listSpecialistDomains()) {
    assert.equal(domain.founder_gate, LL20_FOUNDER_GATE);
    assert.equal(domain.synthetic_marker, LL20_SYNTHETIC_MARKER);
  }
  for (const domain of listActiveSpecialistDomains()) {
    assert.equal(domain.status, DOMAIN_STATUS.ACTIVE);
    assert.equal(domain.generates_heavy_dataset, true);
  }
  for (const domain of listRoadmapDeferredDomains()) {
    assert.equal(domain.status, "roadmap_deferred");
    assert.equal(domain.generates_heavy_dataset, false);
  }

  const tool = listActiveSpecialistDomains().find((row) => row.id === "compact_multilingual_tool_calling");
  const docs = listActiveSpecialistDomains().find((row) => row.id === "multilingual_document_extraction");
  assert.deepEqual([...tool.languages], ["es", "en", "fr", "nl"]);
  assert.deepEqual([...docs.jurisdictions], ["ES", "BE", "FR", "NL"]);

  const catalogSrc = await readFile(path.join(ROOT, "src/specialist-factory/specialist-catalog.mjs"), "utf8");
  const generatorSrc = await readFile(path.join(ROOT, "src/specialist-factory/dataset-generator.mjs"), "utf8");
  const gapSrc = await readFile(path.join(ROOT, "src/specialist-factory/gap-prioritizer.mjs"), "utf8");
  assert.match(catalogSrc, /from "\.\.\/master\/dynamic-engine-registry\.mjs"/);
  assert.match(generatorSrc, /from "\.\.\/\.\.\/lab\/data-foundry\/schema\.mjs"/);
  assert.match(generatorSrc, /from "\.\.\/finance-brief\.mjs"/);
  assert.match(generatorSrc, /from "\.\.\/intelligence\/document-intelligence\.mjs"/);
  assert.match(generatorSrc, /tool-catalog-v3\.mjs/);
  assert.match(generatorSrc, /from "\.\.\/master\/experiment-planner\.mjs"/);
  assert.match(gapSrc, /from "\.\.\/master\/dynamic-engine-registry\.mjs"/);
  assert.doesNotMatch(generatorSrc, /export function createFinanceBrief/);
  assert.doesNotMatch(gapSrc, /export function selectEngineForTask/);
  assert.equal(typeof createFinanceBrief, "function");
  assert.equal(typeof classifyDocumentType, "function");
  assert.equal(typeof selectEngineForTask, "function");
});

test("[LL20] tax/finance: el generativo solo clasifica, extrae y explica; el cálculo es determinista", () => {
  assert.equal(assertTaxFinanceGenerativeInvariant(), true);
  assert.deepEqual([...TAX_FINANCE_GENERATIVE_INVARIANT.generative_allowed_roles], [
    "classification",
    "extraction",
    "explanation"
  ]);
  assert.equal(TAX_FINANCE_GENERATIVE_INVARIANT.calculations, "deterministic_verifiable_engines_only");
  assert.equal(TAX_FINANCE_GENERATIVE_INVARIANT.llm_is_numeric_source, false);
  assert.equal(TAX_FINANCE_GENERATIVE_INVARIANT.calculation_engine_id, DETERMINISTIC_ENGINE_ID);

  for (const id of ["tax", "finance"]) {
    const domain = listSpecialistDomains().find((row) => row.id === id);
    assert.deepEqual([...domain.generative_allowed_roles], [...GENERATIVE_ALLOWED_ROLES]);
    assert.equal(domain.always_defer_numeric_to_deterministic, true);
    assert.equal(domain.generative_allowed_roles.includes("numeric_calculation"), false);
    const route = routeNumericCalculation(id, id === "tax" ? "tax" : "financial_calculation");
    assert.equal(route.deferred, true);
    assert.equal(route.engine_id, DETERMINISTIC_ENGINE_ID);
    assert.equal(route.family, "deterministic_engine");
  }

  assert.throws(
    () =>
      assertTaxFinanceGenerativeInvariant({
        id: "tax",
        generative_allowed_roles: ["classification", "numeric_calculation"],
        always_defer_numeric_to_deterministic: true
      }),
    /rol generativo no permitido|numeric_calculation|fail-closed/
  );
});

test("[LL20] evaluateTrainingJustification solo puede pilotar las 2 especialidades activas", () => {
  const report = evaluateTrainingJustification();
  assert.equal(report.founder_gate, "REQUIRED");
  assert.equal(report.gpu_training_launched, false);
  assert.equal(report.train_all_eight, false);
  assert.equal(report.simultaneous_all_domains_blocked, true);
  assert.equal(report.domains.length, 8);
  assert.ok(report.authorized_pilots.length <= 2);
  assert.deepEqual([...report.authorized_pilots].sort(), [...ACTIVE_SPECIALIST_IDS].sort());

  const byId = Object.fromEntries(report.domains.map((row) => [row.domain, row]));
  assert.equal(byId.compact_multilingual_tool_calling.decision, TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT);
  assert.equal(byId.multilingual_document_extraction.decision, TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT);
  assert.equal(byId.tax.decision, TRAINING_DECISIONS.DO_NOT_TRAIN_USE_DETERMINISTIC);
  assert.equal(byId.finance.decision, TRAINING_DECISIONS.DO_NOT_TRAIN_USE_DETERMINISTIC);
  for (const id of ROADMAP_DEFERRED_DOMAIN_IDS) {
    assert.notEqual(byId[id].decision, TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT);
    assert.equal(byId[id].catalog_status, DOMAIN_STATUS.ROADMAP_DEFERRED);
  }
  assert.equal(report.numeric_routing.tax.engine_id, DETERMINISTIC_ENGINE_ID);
  assert.equal(report.numeric_routing.finance.family, "deterministic_engine");
});

test("[LL20] un intento de justificar los 8 dominios queda bloqueado", () => {
  const aggressive = Object.fromEntries(
    SPECIALIST_DOMAIN_IDS.map((domain) => [
      domain,
      {
        verified: true,
        numeric_calculation: false,
        scores: { deterministic_engine: 0.2, base_full_prompt: 0.3, rag: 0.31 }
      }
    ])
  );
  const report = evaluateTrainingJustification(aggressive);
  const pilots = report.domains.filter((row) => row.decision === TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT);
  assert.ok(pilots.length <= 2);
  assert.equal(pilots.every((row) => ACTIVE_SPECIALIST_IDS.includes(row.domain)), true);
  assert.equal(report.domains.find((row) => row.domain === "tax").decision, TRAINING_DECISIONS.DO_NOT_TRAIN_USE_DETERMINISTIC);
  assert.equal(report.domains.find((row) => row.domain === "finance").decision, TRAINING_DECISIONS.DO_NOT_TRAIN_USE_DETERMINISTIC);

  assert.throws(
    () =>
      assertPilotTrainingPolicy({
        gpu_training_launched: false,
        domains: SPECIALIST_DOMAIN_IDS.map((domain) => ({
          domain,
          decision: TRAINING_DECISIONS.TRAINING_JUSTIFIED_PILOT
        }))
      }),
    /entrenamiento simultáneo bloqueado|8 dominios|piloto no activo|roadmap_deferred/
  );
});

test("[LL20] sin evidencia verificada no se autoriza entrenamiento", () => {
  const report = evaluateTrainingJustification({
    compact_multilingual_tool_calling: {
      verified: false,
      scores: { deterministic_engine: 0.1, base_full_prompt: 0.1, rag: 0.1 }
    }
  });
  assert.equal(report.domains.length, 1);
  assert.equal(report.domains[0].decision, TRAINING_DECISIONS.DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG);
  assert.deepEqual(report.authorized_pilots, []);
});

test("[LL20] solo las 2 especialidades activas generan datasets sintéticos deterministas", async () => {
  const first = generateAllSpecialistDatasets({ seed: 20261221 });
  const second = generateAllSpecialistDatasets({ seed: 20261221 });
  const households = buildSyntheticPilotHouseholds();
  assert.equal(households.length, 20);
  assert.deepEqual(Object.keys(first).sort(), [...ACTIVE_SPECIALIST_IDS].sort());

  for (const domain of ROADMAP_DEFERRED_DOMAIN_IDS) {
    assert.throws(
      () => generateDomainDataset({ domain, seed: 1 }),
      /roadmap_deferred|ROADMAP_DATASET_BLOCKED|fail-closed/
    );
  }

  const jurisdictionsSeen = new Set();
  const languagesSeen = new Set();

  for (const domain of ACTIVE_SPECIALIST_IDS) {
    const dataset = first[domain];
    assert.equal(verifyGeneratedDataset(dataset), true);
    assert.equal(dataset.manifest.dataset_sha256, second[domain].manifest.dataset_sha256);
    assert.equal(dataset.manifest.marker, LL20_SYNTHETIC_MARKER);
    assert.equal(dataset.manifest.gpu_training_launched, false);
    assert.equal(dataset.manifest.founder_gate, "REQUIRED");
    assert.equal(dataset.records.length, 40);

    const splitHouseholds = {
      train: new Set(dataset.splits.train.map((row) => row.household_id)),
      val: new Set(dataset.splits.val.map((row) => row.household_id)),
      blind_candidate: new Set(dataset.splits.blind_candidate.map((row) => row.household_id))
    };
    for (const id of splitHouseholds.train) {
      assert.equal(splitHouseholds.val.has(id), false);
      assert.equal(splitHouseholds.blind_candidate.has(id), false);
    }
    for (const id of splitHouseholds.val) {
      assert.equal(splitHouseholds.blind_candidate.has(id), false);
    }

    const promptHashes = new Set();
    for (const record of dataset.records) {
      assert.equal(record.marker, LL20_SYNTHETIC_MARKER);
      assert.equal(record.pii, false);
      assert.equal(record.synthetic_only, true);
      assert.equal(record.founder_gate, "REQUIRED");
      assert.equal(record.llm_is_numeric_source, false);
      assert.equal(record.assistant_target.endsWith(LL20_EOS_TOKEN), true);
      assert.equal(validateAssistantTarget(record.assistant_target, { expectJson: true }), true);
      assert.equal(promptHashes.has(record.prompt_hash), false);
      promptHashes.add(record.prompt_hash);
      const privacy = scanPrivacyAndSecurity({ ...record, expectedResponse: record.assistant_target });
      assert.equal(privacy.safe, true, privacy.issues.join(","));
      languagesSeen.add(record.language);
      if (record.jurisdiction) jurisdictionsSeen.add(record.jurisdiction);

      if (domain === "compact_multilingual_tool_calling") {
        const body = record.assistant_target.slice(0, -LL20_EOS_TOKEN.length);
        assert.equal(validateE08V3Decision(JSON.parse(body)).valid, true);
      }
      if (domain === "multilingual_document_extraction") {
        assert.equal(record.expected.numeric_deferred, true);
        assert.equal(record.expected.invented_amounts, false);
        assert.equal(record.numeric_engine, DETERMINISTIC_ENGINE_ID);
        assert.equal(record.calculations, "deterministic_verifiable_engines_only");
        assert.equal(LL20_DOCUMENT_JURISDICTIONS.includes(record.jurisdiction), true);
      }
    }

    for (const split of LL20_SPLITS) {
      assert.equal(dataset.manifest.splits[split].sha256.length, 64);
      assert.ok(dataset.manifest.splits[split].count > 0);
    }
  }

  for (const language of ["es", "en", "fr", "nl"]) {
    assert.equal(languagesSeen.has(language), true);
  }
  for (const jurisdiction of ["ES", "BE", "FR", "NL"]) {
    assert.equal(jurisdictionsSeen.has(jurisdiction), true);
  }
});

test("[LL20] la contaminación entre splits es fail-closed por hogar y prompt_hash", () => {
  const households = buildSyntheticPilotHouseholds();
  assert.throws(
    () =>
      assertDisjointHouseholdSplits({
        train: [households[0], households[1]],
        val: [households[1], households[2]],
        blind_candidate: [households[3]]
      }),
    /contaminación|HOUSEHOLD_SPLIT_OVERLAP|fail-closed/
  );

  const dataset = generateDomainDataset({ domain: "compact_multilingual_tool_calling", seed: 7 });
  const leaked = dataset.records.map((record) => ({ ...record }));
  leaked[0] = {
    ...dataset.splits.train[0],
    split: "blind_candidate"
  };
  assert.throws(() => assertDisjointDatasetRecords(leaked), /contaminación|fail-closed/);

  const hashLeak = dataset.records.map((record) => ({ ...record }));
  hashLeak[hashLeak.length - 1] = {
    ...hashLeak[hashLeak.length - 1],
    prompt_hash: hashLeak[0].prompt_hash
  };
  assert.throws(() => assertDisjointDatasetRecords(hashLeak), /prompt_hash|contaminación|fail-closed/);
});

test("[LL20] los objetivos del asistente exigen <|im_end|> y rechazan run-on E08-P2", () => {
  assert.equal(validateAssistantTarget(`Respuesta sintética limpia.${LL20_EOS_TOKEN}`), true);
  assert.throws(() => validateAssistantTarget("Respuesta sin EOS"), /<\|im_end\|>|EOS/);
  assert.throws(
    () => validateAssistantTarget(`Hola.\nuser: sigue inventando${LL20_EOS_TOKEN}`),
    /run-on|EOS sucio/
  );
  assert.throws(
    () => validateAssistantTarget(`{"mode":"SELECT_TOOL"}${LL20_EOS_TOKEN} `),
    /<\|im_end\|>|EOS/
  );
});

test("[LL20] no escribe ni lee splits sellados y serializa JSONL reproducible", async () => {
  const dataset = generateDomainDataset({ domain: "multilingual_document_extraction", seed: 11 });
  const tmp = await mkdtemp(path.join(os.tmpdir(), "ll20-"));
  try {
    const written = writeDomainDataset(dataset, tmp);
    assert.deepEqual(written.files.sort(), ["blind_candidate.jsonl", "manifest.json", "train.jsonl", "val.jsonl"]);
    const manifest = JSON.parse(await readFile(path.join(tmp, "manifest.json"), "utf8"));
    assert.equal(manifest.dataset_sha256, dataset.manifest.dataset_sha256);
    const train = await readFile(path.join(tmp, "train.jsonl"), "utf8");
    assert.match(train, /SYNTHETIC_LIFE_LAB/);
    assert.equal(train.includes("<|im_end|>"), true);
    assert.equal(train.includes("deterministic_verifiable_engines_only"), true);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }

  assert.throws(
    () => writeDomainDataset(dataset, path.join(ROOT, SEALED_FINAL)),
    /sellado|SEALED/
  );
});
