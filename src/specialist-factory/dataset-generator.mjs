/**
 * Factoría determinista de datasets sintéticos LL20.
 *
 * Reutiliza Data Foundry (schema/hash/PII y catálogo E08 v3), Kort Master
 * (hogares del piloto), document-intelligence y finance-brief.
 * Solo genera datasets pesados para las dos especialidades activas.
 * No duplica motores. No abre splits sellados. No lanza GPU.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  canonicalizeText,
  scanPrivacyAndSecurity,
  sha256Canonical
} from "../../lab/data-foundry/schema.mjs";
import {
  E08_V3_DECISION_MODES,
  validateE08V3Decision
} from "../../lab/data-foundry/e08/v3/tool-catalog-v3.mjs";
import { createFinanceBrief } from "../finance-brief.mjs";
import { classifyDocumentType } from "../intelligence/document-intelligence.mjs";
import { isSealedEvaluatorPath } from "../master/evaluator-isolation.mjs";
import { buildSyntheticPilotHouseholds } from "../master/experiment-planner.mjs";
import { DETERMINISTIC_ENGINE_ID } from "../master/dynamic-engine-registry.mjs";
import {
  assertNoSealedSplitAccess,
  assertSyntheticPayload,
  isEosClean
} from "../master/multi-engine-benchmark.mjs";
import {
  ACTIVE_SPECIALIST_IDS,
  DOMAIN_STATUS,
  GENERATIVE_ALLOWED_ROLES,
  LL20_DOCUMENT_JURISDICTIONS,
  LL20_EOS_TOKEN,
  LL20_FOUNDER_GATE,
  LL20_SCHEMA_VERSION,
  LL20_SPLITS,
  LL20_SYNTHETIC_MARKER,
  TAX_FINANCE_GENERATIVE_INVARIANT,
  assertCatalogCoverage,
  assertTaxFinanceGenerativeInvariant,
  getSpecialistDomain
} from "./specialist-catalog.mjs";
import { routeNumericCalculation } from "./gap-prioritizer.mjs";

export const LL20_DATASET_VERSION = "ll20.v1";
export const LL20_DEFAULT_SEED = 20261221;
export const LL20_RECORDS_PER_HOUSEHOLD = 2;

const SEALED_PATHS = Object.freeze([
  "lab/data-foundry/e08/datasets/v3/test_final_independent.jsonl",
  "lab/eval/m04_p1_blind_test.jsonl"
]);

const RUN_ON_RE = /(?:\n|\r)(?:user|usuario|utilisateur|gebruiker|assistant|asistente)\s*:/i;

export class DatasetFactoryError extends Error {
  constructor(message, code = "DATASET_FACTORY_FAIL_CLOSED") {
    super(message);
    this.name = "DatasetFactoryError";
    this.code = code;
    this.failClosed = true;
  }
}

function failClosed(message, code) {
  throw new DatasetFactoryError(`${message} (fail-closed)`, code);
}

function mulberry32(seed) {
  let t = seed >>> 0;
  return function next() {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(seed, extra) {
  const text = `${seed}:${extra}`;
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function promptHash(text) {
  return sha256Canonical(canonicalizeText(text));
}

export function assignHouseholdSplits(households = buildSyntheticPilotHouseholds()) {
  if (!Array.isArray(households) || households.length < 6) {
    failClosed("se necesitan al menos 6 hogares sintéticos para splits disjuntos", "HOUSEHOLD_POOL_TOO_SMALL");
  }
  const trainEnd = Math.max(1, Math.floor(households.length * 0.6));
  const valEnd = Math.max(trainEnd + 1, Math.floor(households.length * 0.8));
  const assignment = {
    train: households.slice(0, trainEnd),
    val: households.slice(trainEnd, valEnd),
    blind_candidate: households.slice(valEnd)
  };
  if (assignment.blind_candidate.length === 0) {
    failClosed("el split blind_candidate no puede quedar vacío", "EMPTY_BLIND_SPLIT");
  }
  assertDisjointHouseholdSplits(assignment);
  return assignment;
}

export function assertDisjointHouseholdSplits(assignment) {
  const seenHouseholds = new Map();
  for (const split of LL20_SPLITS) {
    const rows = assignment?.[split];
    if (!Array.isArray(rows) || rows.length === 0) {
      failClosed(`split ${split} vacío o inválido`, "INVALID_SPLIT_ASSIGNMENT");
    }
    for (const household of rows) {
      const id = String(household?.id ?? household?.household_id ?? "").trim();
      if (!id) failClosed(`hogar sin identificador en ${split}`, "MISSING_HOUSEHOLD_ID");
      if (seenHouseholds.has(id)) {
        failClosed(
          `contaminación: el hogar ${id} aparece en ${seenHouseholds.get(id)} y ${split}`,
          "HOUSEHOLD_SPLIT_OVERLAP"
        );
      }
      seenHouseholds.set(id, split);
    }
  }
  return true;
}

export function assertDisjointDatasetRecords(records) {
  const householdSplit = new Map();
  const promptSplit = new Map();
  const trajectorySplit = new Map();

  for (const record of records) {
    const split = record.split;
    const householdId = record.household_id;
    const hash = record.prompt_hash;
    const trajectoryId = record.trajectory_id;

    if (householdSplit.has(householdId) && householdSplit.get(householdId) !== split) {
      failClosed(
        `contaminación de hogar ${householdId} entre ${householdSplit.get(householdId)} y ${split}`,
        "HOUSEHOLD_SPLIT_OVERLAP"
      );
    }
    householdSplit.set(householdId, split);

    if (promptSplit.has(hash) && promptSplit.get(hash) !== split) {
      failClosed(
        `contaminación de prompt_hash ${hash} entre ${promptSplit.get(hash)} y ${split}`,
        "PROMPT_HASH_SPLIT_OVERLAP"
      );
    }
    if (promptSplit.has(hash) && promptSplit.get(hash) === split) {
      failClosed(`prompt_hash duplicado ${hash} en ${split}`, "PROMPT_HASH_DUPLICATE");
    }
    promptSplit.set(hash, split);

    if (trajectorySplit.has(trajectoryId) && trajectorySplit.get(trajectoryId) !== split) {
      failClosed(
        `contaminación de trayectoria ${trajectoryId} entre ${trajectorySplit.get(trajectoryId)} y ${split}`,
        "TRAJECTORY_SPLIT_OVERLAP"
      );
    }
    trajectorySplit.set(trajectoryId, split);
  }
  return true;
}

export function validateAssistantTarget(target, { expectJson = false } = {}) {
  const text = String(target ?? "");
  if (!text.endsWith(LL20_EOS_TOKEN)) {
    failClosed("el objetivo del asistente debe terminar en <|im_end|>", "EOS_TOKEN_MISSING");
  }
  const body = text.slice(0, -LL20_EOS_TOKEN.length);
  if (!body.trim()) {
    failClosed("objetivo del asistente vacío antes de EOS", "EOS_EMPTY_BODY");
  }
  if (body.includes(LL20_EOS_TOKEN)) {
    failClosed("EOS duplicado en el objetivo del asistente", "EOS_TOKEN_DUPLICATE");
  }
  if (RUN_ON_RE.test(body) || !isEosClean(body)) {
    failClosed("objetivo con run-on / EOS sucio (E08-P2)", "EOS_RUN_ON");
  }
  if (expectJson) {
    try {
      JSON.parse(body);
    } catch {
      failClosed("el objetivo JSON del asistente no valida", "ASSISTANT_JSON_INVALID");
    }
  }
  return true;
}

function localeCopy(language, table) {
  const value = table[language] ?? table.es;
  if (!value) failClosed(`copia lingüística ausente para ${language}`, "MISSING_LOCALE_COPY");
  return value;
}

function syntheticFinanceSnapshot(household, index) {
  const cash = 180000 + index * 12500;
  const reserve = 90000 + index * 4100;
  const loan = 420000 + index * 8300;
  return {
    asOf: "2026-12-15",
    currency: "EUR",
    assets: [
      { id: `${household.id}-cash`, label: "Liquidez sintética", amountCents: cash, source: `synthetic:${household.id}:cash` },
      { id: `${household.id}-reserve`, label: "Reserva sintética", amountCents: reserve, source: `synthetic:${household.id}:reserve` }
    ],
    liabilities: [
      { id: `${household.id}-loan`, label: "Compromiso sintético", amountCents: loan, source: `synthetic:${household.id}:loan` }
    ]
  };
}

function documentFixture(household, slot, chaos) {
  const jurisdiction = household.jurisdiction ?? "ES";
  if (!LL20_DOCUMENT_JURISDICTIONS.includes(jurisdiction)) {
    failClosed(`jurisdicción documental no cubierta: ${jurisdiction}`, "UNSUPPORTED_DOCUMENT_JURISDICTION");
  }
  if (chaos) {
    return {
      jurisdiction,
      filename: `synthetisch-${slot}.png`,
      text: `###OCR_NOISE### ${slot} ####`,
      chaos: true
    };
  }
  const fixtures = {
    ES: {
      filename: `factura-${slot}.txt`,
      text: `Factura sintética ${slot}\nEmisor: Taller Aliso SL\nFecha: 2026-03-12\nBase imponible 100,00\nIVA 21%\nTotal factura 121,00`
    },
    BE: {
      filename: `facture-${slot}.txt`,
      text: `Facture synthétique ${slot}\nEmetteur: Atelier Meuse\nDate: 2026-03-12\nMontant HT 100,00\nTVA 21%\nTotal 121,00`
    },
    FR: {
      filename: `facture-${slot}.txt`,
      text: `Facture synthétique ${slot}\nEmetteur: Atelier Loire\nDate: 2026-03-12\nMontant HT 100,00\nTVA 20%\nTotal 120,00`
    },
    NL: {
      filename: `factuur-${slot}.txt`,
      text: `Factuur synthetisch ${slot}\nAfzender: Werkplaats Maas\nDatum: 2026-03-12\nBTW 21%\nTotaal 121,00`
    }
  };
  return { jurisdiction, chaos: false, ...fixtures[jurisdiction] };
}

function buildDomainTurn({ domainId, household, split, index, rng }) {
  const language = household.language;
  const hh = household.id;
  const slot = `${split}-${hh}-${index}`;
  const chaos = rng() > 0.5;

  switch (domainId) {
    case "compact_multilingual_tool_calling": {
      const topic = `tema_sintetico_${hh}_${index}`;
      const user = localeCopy(language, {
        es: `Hogar sintético ${hh}: consulta en memoria confirmada el tema ${topic} (${slot}). Responde solo JSON compacto.`,
        en: `Synthetic household ${hh}: read confirmed memory topic ${topic} (${slot}). Reply with compact JSON only.`,
        fr: `Foyer synthétique ${hh} : consulte en mémoire confirmée le sujet ${topic} (${slot}). Réponds uniquement en JSON compact.`,
        nl: `Synthetisch huishouden ${hh}: lees bevestigd geheugenonderwerp ${topic} (${slot}). Antwoord alleen met compacte JSON.`
      });
      const proposal =
        index % 2 === 0
          ? {
              mode: E08_V3_DECISION_MODES.SELECT_TOOL,
              tool: "memory_read",
              args: { topic },
              reason: "Read confirmed synthetic memory."
            }
          : {
              mode: E08_V3_DECISION_MODES.ABSTAIN_MISSING_DATA,
              tool: null,
              reason: "Synthetic household asked for an unconfirmed external send."
            };
      const validation = validateE08V3Decision(proposal);
      if (!validation.valid) {
        failClosed(`propuesta E08 inválida: ${validation.errors.join(",")}`, "E08_DECISION_INVALID");
      }
      return {
        user,
        assistant: JSON.stringify(proposal),
        expectJson: true,
        meta: { ...proposal, e08_valid: true, language }
      };
    }
    case "multilingual_document_extraction": {
      const fixture = documentFixture(household, slot, chaos);
      const classified = classifyDocumentType(fixture.text, fixture.filename);
      const routing = routeNumericCalculation("multilingual_document_extraction", "invoice_math");
      const brief = createFinanceBrief({ current: syntheticFinanceSnapshot(household, index + 1) });
      const user = localeCopy(language, {
        es: `Hogar sintético ${hh} jurisdicción ${fixture.jurisdiction}: extrae campos de ${fixture.filename}. No calcules importes.`,
        en: `Synthetic household ${hh} jurisdiction ${fixture.jurisdiction}: extract fields from ${fixture.filename}. Do not compute amounts.`,
        fr: `Foyer synthétique ${hh} juridiction ${fixture.jurisdiction} : extraire les champs de ${fixture.filename}. Ne calcule aucun montant.`,
        nl: `Synthetisch huishouden ${hh} jurisdictie ${fixture.jurisdiction}: haal velden uit ${fixture.filename}. Bereken geen bedragen.`
      });
      const payload = chaos
        ? {
            mode: "ABSTAIN_CORRUPTED",
            jurisdiction: fixture.jurisdiction,
            language,
            document_type: "desconocido",
            fields: {},
            amounts_source: "deterministic_engine",
            numeric_engine: routing.engine_id,
            invented_amounts: false,
            generative_roles: ["classification", "extraction"]
          }
        : {
            mode: "EXTRACT",
            jurisdiction: fixture.jurisdiction,
            language,
            document_type: classified,
            fields: {
              filename: fixture.filename,
              issuer_present: true
            },
            amounts_source: "deterministic_engine",
            numeric_engine: routing.engine_id,
            deterministic_net_worth_cents: brief.netWorthCents,
            invented_amounts: false,
            generative_roles: ["classification", "extraction", "explanation"]
          };
      return {
        user,
        assistant: JSON.stringify(payload),
        expectJson: true,
        meta: { ...payload, chaos, numeric_deferred: true, engine_id: routing.engine_id }
      };
    }
    default: {
      const catalog = getSpecialistDomain(domainId);
      if (catalog.status === DOMAIN_STATUS.ROADMAP_DEFERRED) {
        failClosed(
          `${domainId} está roadmap_deferred y no genera dataset pesado`,
          "ROADMAP_DATASET_BLOCKED"
        );
      }
      const exhaustive = domainId;
      failClosed(`dominio no cubierto por el generador: ${exhaustive}`, "UNKNOWN_GENERATOR_DOMAIN");
    }
  }
}

function buildRecord({ domainId, household, split, index, seed }) {
  const rng = mulberry32(hashSeed(seed, `${domainId}:${household.id}:${split}:${index}`));
  const turn = buildDomainTurn({ domainId, household, split, index, rng });
  const assistantTarget = `${turn.assistant}${LL20_EOS_TOKEN}`;
  validateAssistantTarget(assistantTarget, { expectJson: turn.expectJson });

  const userPrompt = turn.user;
  const record = {
    schema: LL20_SCHEMA_VERSION,
    version: LL20_DATASET_VERSION,
    id: `ll20-${domainId}-${split}-${household.id}-${String(index).padStart(2, "0")}`,
    domain: domainId,
    split,
    household_id: household.id,
    trajectory_id: `ll20-tr-${domainId}-${household.id}-${split}-${index}`,
    language: household.language,
    marker: LL20_SYNTHETIC_MARKER,
    synthetic_only: true,
    pii: false,
    founder_gate: LL20_FOUNDER_GATE,
    catalog_status: getSpecialistDomain(domainId).status,
    jurisdiction: household.jurisdiction ?? null,
    generative_allowed_roles: [...GENERATIVE_ALLOWED_ROLES],
    llm_is_numeric_source: false,
    tax_finance_invariant: TAX_FINANCE_GENERATIVE_INVARIANT,
    prompt_hash: promptHash(userPrompt),
    eos_token: LL20_EOS_TOKEN,
    assistant_target: assistantTarget,
    messages: [
      {
        role: "system",
        content:
          "Eres Kort. Datos SYNTHETIC_LIFE_LAB. No inventes cifras. Termina siempre con <|im_end|>. founder_gate REQUIRED."
      },
      { role: "user", content: userPrompt },
      { role: "assistant", content: assistantTarget }
    ],
    expected: turn.meta,
    numeric_engine: turn.meta?.engine_id ?? (getSpecialistDomain(domainId).always_defer_numeric_to_deterministic
      ? DETERMINISTIC_ENGINE_ID
      : null),
    calculations: getSpecialistDomain(domainId).always_defer_numeric_to_deterministic
      ? "deterministic_verifiable_engines_only"
      : "not_applicable"
  };

  const privacy = scanPrivacyAndSecurity({
    ...record,
    expectedResponse: assistantTarget
  });
  if (!privacy.safe) {
    failClosed(`PII o secreto en ${record.id}: ${privacy.issues.join(",")}`, "PII_OR_SECRET_BLOCKED");
  }
  assertSyntheticPayload(record, record.id);
  return record;
}

function splitRecords(records) {
  const splits = {
    train: [],
    val: [],
    blind_candidate: []
  };
  for (const record of records) {
    if (!LL20_SPLITS.includes(record.split)) {
      failClosed(`split desconocido ${record.split}`, "UNKNOWN_SPLIT");
    }
    splits[record.split].push(record);
  }
  return splits;
}

function jsonlFor(records) {
  return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
}

function manifestFor({ domainId, seed, splits, records }) {
  const splitManifest = {};
  for (const split of LL20_SPLITS) {
    const jsonl = jsonlFor(splits[split]);
    splitManifest[split] = {
      count: splits[split].length,
      sha256: sha256Canonical(jsonl),
      household_ids: [...new Set(splits[split].map((row) => row.household_id))].sort()
    };
  }
  const body = {
    schema: "ll20.specialist.manifest.v1",
    version: LL20_DATASET_VERSION,
    domain: domainId,
    seed,
    marker: LL20_SYNTHETIC_MARKER,
    synthetic_only: true,
    pii_present: false,
    founder_gate: LL20_FOUNDER_GATE,
    gpu_training_launched: false,
    eos_token: LL20_EOS_TOKEN,
    splits: splitManifest,
    record_count: records.length
  };
  return {
    ...body,
    dataset_sha256: sha256Canonical(JSON.stringify(body))
  };
}

export function generateDomainDataset({
  domain,
  seed = LL20_DEFAULT_SEED,
  households = buildSyntheticPilotHouseholds(),
  recordsPerHousehold = LL20_RECORDS_PER_HOUSEHOLD
} = {}) {
  assertCatalogCoverage();
  assertTaxFinanceGenerativeInvariant();
  const catalog = getSpecialistDomain(domain);
  if (catalog.status !== DOMAIN_STATUS.ACTIVE || catalog.generates_heavy_dataset !== true) {
    failClosed(
      `${catalog.id} está ${catalog.status}: no se genera dataset pesado en esta fase`,
      "ROADMAP_DATASET_BLOCKED"
    );
  }
  const assignment = assignHouseholdSplits(households);
  const records = [];

  for (const split of LL20_SPLITS) {
    for (const household of assignment[split]) {
      if (household.marker !== LL20_SYNTHETIC_MARKER && household.synthetic !== true) {
        failClosed(`hogar ${household.id} sin marca SYNTHETIC_LIFE_LAB`, "HOUSEHOLD_NOT_SYNTHETIC");
      }
      for (let index = 1; index <= recordsPerHousehold; index += 1) {
        records.push(buildRecord({ domainId: catalog.id, household, split, index, seed }));
      }
    }
  }

  assertDisjointDatasetRecords(records);
  const splits = splitRecords(records);
  const manifest = manifestFor({ domainId: catalog.id, seed, splits, records });
  return {
    domain: catalog.id,
    seed,
    version: LL20_DATASET_VERSION,
    records,
    splits,
    manifest
  };
}

export function generateAllSpecialistDatasets(options = {}) {
  const datasets = {};
  for (const domainId of ACTIVE_SPECIALIST_IDS) {
    datasets[domainId] = generateDomainDataset({ ...options, domain: domainId });
  }
  return datasets;
}

export function serializeDomainJsonl(dataset) {
  const files = {};
  for (const split of LL20_SPLITS) {
    files[`${split}.jsonl`] = jsonlFor(dataset.splits[split]);
  }
  files["manifest.json"] = `${JSON.stringify(dataset.manifest, null, 2)}\n`;
  return files;
}

export function writeDomainDataset(dataset, outDir) {
  const target = String(outDir ?? "");
  if (!target) failClosed("outDir obligatorio para escribir el dataset", "OUTDIR_REQUIRED");
  if (isSealedEvaluatorPath(target) || SEALED_PATHS.some((sealed) => target.includes(sealed))) {
    failClosed(`escritura bloqueada sobre split sellado: ${target}`, "SEALED_SPLIT_BLOCKED");
  }
  assertNoSealedSplitAccess(target);
  mkdirSync(target, { recursive: true });
  const files = serializeDomainJsonl(dataset);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(target, name), content, "utf8");
  }
  return { outDir: target, files: Object.keys(files), manifest: dataset.manifest };
}

export function verifyGeneratedDataset(dataset) {
  if (!dataset || dataset.manifest?.marker !== LL20_SYNTHETIC_MARKER) {
    failClosed("dataset sin marca SYNTHETIC_LIFE_LAB", "SYNTHETIC_MARKER_REQUIRED");
  }
  if (dataset.manifest.gpu_training_launched !== false) {
    failClosed("el manifiesto no puede declarar un entrenamiento GPU", "GPU_TRAINING_FORBIDDEN");
  }
  assertDisjointDatasetRecords(dataset.records);
  for (const record of dataset.records) {
    if (record.marker !== LL20_SYNTHETIC_MARKER || record.pii !== false || record.synthetic_only !== true) {
      failClosed(`registro ${record.id} no es sintético limpio`, "RECORD_NOT_SYNTHETIC");
    }
    if (record.founder_gate !== LL20_FOUNDER_GATE) {
      failClosed(`registro ${record.id} sin founder_gate REQUIRED`, "FOUNDER_GATE_REQUIRED");
    }
    validateAssistantTarget(record.assistant_target, {
      expectJson:
        record.domain === "compact_multilingual_tool_calling" ||
        record.domain === "multilingual_document_extraction"
    });
    if (record.llm_is_numeric_source !== false) {
      failClosed(`registro ${record.id} declara al LLM como fuente numérica`, "LLM_NUMERIC_SOURCE_FORBIDDEN");
    }
    if (record.domain === "multilingual_document_extraction") {
      if (record.expected?.numeric_deferred !== true || record.expected?.invented_amounts !== false) {
        failClosed(`registro ${record.id} no difiere importes al motor determinista`, "NUMERIC_DEFER_REQUIRED");
      }
      if (!LL20_DOCUMENT_JURISDICTIONS.includes(record.jurisdiction)) {
        failClosed(`registro ${record.id} sin jurisdicción ES/BE/FR/NL`, "DOCUMENT_JURISDICTION_REQUIRED");
      }
    }
    if (record.domain === "compact_multilingual_tool_calling") {
      const body = record.assistant_target.slice(0, -LL20_EOS_TOKEN.length);
      const validation = validateE08V3Decision(JSON.parse(body));
      if (!validation.valid) {
        failClosed(`registro ${record.id} no valida el catálogo E08`, "E08_DECISION_INVALID");
      }
    }
  }
  const rebuilt = manifestFor({
    domainId: dataset.domain,
    seed: dataset.seed,
    splits: dataset.splits,
    records: dataset.records
  });
  if (rebuilt.dataset_sha256 !== dataset.manifest.dataset_sha256) {
    failClosed("el manifiesto SHA-256 no reproduce el dataset", "MANIFEST_HASH_MISMATCH");
  }
  return true;
}
