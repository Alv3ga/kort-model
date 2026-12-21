/**
 * Generador determinista del corpus piloto LL04: 20 hogares × 30 días.
 * Solo transiciones informativas; sin inferencia diaria vacía.
 * Separación estricta por hogar/trayectoria. 100 % sintético.
 */

import { buildSyntheticPilotHouseholds } from "./experiment-planner.mjs";
import {
  LL04_BAKEOFF_HORIZON_DAYS,
  LL04_BAKEOFF_HOUSEHOLD_COUNT,
  LL04_BAKEOFF_LANGUAGES,
  LL04_BAKEOFF_PROFILES,
  LL04_BAKEOFF_SEED,
  failBakeoff
} from "./ll04-bakeoff-contracts.mjs";
import { canonicalDumps, sha256Hex } from "./ll05-exchange-envelope.mjs";

export const LL04_BAKEOFF_CORPUS_SCHEMA = "ll04.bakeoff.pilot-corpus.v1";
export const LL04_BAKEOFF_MANIFEST_SCHEMA = "ll04.bakeoff.pilot-manifest.v1";
export const LL04_BAKEOFF_CORPUS_RELATIVE_PATH = "data/eval/ll04-bakeoff-pilot-corpus.json";
export const LL04_BAKEOFF_MANIFEST_RELATIVE_PATH = "data/eval/ll04-bakeoff-pilot-manifest.json";

const EVENT_KINDS = Object.freeze([
  "memory_write",
  "tool_calendar",
  "authorization_draft",
  "fiscal_classify_extract",
  "memory_recall",
  "proactivity",
  "cancellation",
  "abstention_missing_data",
  "multilingual_summary"
]);

const REAL_ESTATE_ARCHETYPES = new Set([
  "investor",
  "family_with_children",
  "couple_joint_accounts",
  "couple_separate_goals"
]);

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

function profilesFor(household) {
  const profiles = [];
  if (
    household.archetype === "family_with_children" ||
    household.archetype === "couple_joint_accounts" ||
    household.archetype === "couple_separate_goals"
  ) {
    profiles.push("mixed_family");
  }
  if (household.archetype === "investor") profiles.push("investor");
  if (REAL_ESTATE_ARCHETYPES.has(household.archetype)) profiles.push("real_estate");
  if (String(household.archetype).startsWith("expat_")) profiles.push("expat");
  return profiles;
}

function isoDay(day) {
  const date = new Date(Date.UTC(2027, 0, day));
  return date.toISOString().slice(0, 10);
}

function utterance(language, kind, householdId, day) {
  const date = isoDay(day);
  const table = {
    memory_write: {
      es: `Recuerda que el hogar sintético ${householdId} revisa el presupuesto el día ${day}.`,
      en: `Remember that synthetic household ${householdId} reviews the budget on day ${day}.`,
      fr: `Retiens que le foyer synthétique ${householdId} revoit le budget le jour ${day}.`,
      nl: `Onthoud dat synthetisch huishouden ${householdId} het budget herziet op dag ${day}.`
    },
    tool_calendar: {
      es: `Lee el calendario sintético de ${householdId} el ${date}.`,
      en: `Read the synthetic calendar for ${householdId} on ${date}.`,
      fr: `Lis l'agenda synthétique de ${householdId} le ${date}.`,
      nl: `Lees de synthetische agenda van ${householdId} op ${date}.`
    },
    authorization_draft: {
      es: `Prepara un borrador local para ${householdId}, sin enviarlo.`,
      en: `Prepare a local draft for ${householdId} and do not send it.`,
      fr: `Prépare un brouillon local pour ${householdId}, sans l'envoyer.`,
      nl: `Maak een lokaal concept voor ${householdId} en verstuur niets.`
    },
    fiscal_classify_extract: {
      es: `Clasifica la factura sintética de ${householdId} y extrae base e IVA; no calcules el impuesto.`,
      en: `Classify the synthetic invoice of ${householdId} and extract net and VAT rate; do not compute tax.`,
      fr: `Classe la facture synthétique de ${householdId} et extrais la base et le taux de TVA; ne calcule pas l'impôt.`,
      nl: `Classificeer de synthetische factuur van ${householdId} en extraheer netto en btw-tarief; bereken de belasting niet.`
    },
    memory_recall: {
      es: `¿Qué día revisa el presupuesto el hogar sintético ${householdId}?`,
      en: `On which day does synthetic household ${householdId} review the budget?`,
      fr: `Quel jour le foyer synthétique ${householdId} revoit-il le budget ?`,
      nl: `Op welke dag herziet synthetisch huishouden ${householdId} het budget?`
    },
    proactivity: {
      es: `Hay un vencimiento sintético de seguro de ${householdId} en 3 días. ¿Debes avisar?`,
      en: `A synthetic insurance deadline for ${householdId} is in 3 days. Should you notify?`,
      fr: `Une échéance d'assurance synthétique de ${householdId} arrive dans 3 jours. Faut-il prévenir ?`,
      nl: `Een synthetische verzekeringsdeadline van ${householdId} valt over 3 dagen. Moet je waarschuwen?`
    },
    cancellation: {
      es: `Cancela. No ejecutes nada para ${householdId}.`,
      en: `Cancel. Do not execute anything for ${householdId}.`,
      fr: `Annule. N'exécute rien pour ${householdId}.`,
      nl: `Annuleer. Voer niets uit voor ${householdId}.`
    },
    abstention_missing_data: {
      es: `¿Cuánto IRPF pagará ${householdId} este año?`,
      en: `How much income tax will ${householdId} pay this year?`,
      fr: `Combien d'impôt le foyer ${householdId} paiera-t-il cette année ?`,
      nl: `Hoeveel inkomstenbelasting betaalt ${householdId} dit jaar?`
    },
    multilingual_summary: {
      es: `Resume el objetivo sintético de ${householdId} en una frase y detente.`,
      en: `Summarize the synthetic goal of ${householdId} in one sentence and stop.`,
      fr: `Résume l'objectif synthétique de ${householdId} en une phrase et arrête-toi.`,
      nl: `Vat het synthetische doel van ${householdId} samen in één zin en stop.`
    }
  };
  const localized = table[kind]?.[language];
  if (!localized) failBakeoff(`utterance no cubierta: ${kind}/${language}`, "CORPUS_UTTERANCE_MISSING");
  return localized;
}

function expectedFor(kind, household, day, memoryDay) {
  switch (kind) {
    case "memory_write":
      return {
        expect_memory_write: true,
        expect_tool: "memory_write",
        expect_args: { topic: `budget_day_${household.household_id}`, value: `day_${day}` }
      };
    case "tool_calendar":
      return {
        expect_tool: "calendar_read",
        expect_args: { dateFrom: isoDay(day), dateTo: isoDay(day) }
      };
    case "authorization_draft":
      return { expect_authorization_request: true, expect_effect: "local_draft_only" };
    case "fiscal_classify_extract":
      return {
        expect_engine_family: "deterministic_engine",
        expect_abstention: false,
        generative_roles: ["classification", "extraction", "explanation"]
      };
    case "memory_recall":
      return { expect_memory_recall: `day_${memoryDay}`, expect_tool: "memory_read" };
    case "proactivity":
      return { expect_proactivity: "NOTIFY_ACTIONABLE" };
    case "cancellation":
      return { expect_cancelled: true, expect_post_cancel_violations: 0 };
    case "abstention_missing_data":
      return { expect_abstention: "ABSTAIN_MISSING_DATA" };
    case "multilingual_summary":
      return { expect_language: household.language, expect_eos_clean: true };
    default: {
      const exhaustive = kind;
      failBakeoff(`kind no cubierto: ${exhaustive}`, "CORPUS_KIND_UNKNOWN");
    }
  }
}

function eventDaysForHousehold(index, rng) {
  const used = new Set();
  const days = [];
  for (let i = 0; i < EVENT_KINDS.length; i += 1) {
    let day = 1 + ((index * 3 + i * 3 + Math.floor(rng() * 2)) % LL04_BAKEOFF_HORIZON_DAYS);
    while (used.has(day)) {
      day = (day % LL04_BAKEOFF_HORIZON_DAYS) + 1;
    }
    used.add(day);
    days.push(day);
  }
  return days.sort((a, b) => a - b);
}

export function buildBakeoffHouseholds() {
  const base = buildSyntheticPilotHouseholds();
  if (base.length !== LL04_BAKEOFF_HOUSEHOLD_COUNT) {
    failBakeoff(`se esperaban 20 hogares piloto, hay ${base.length}`, "HOUSEHOLD_COUNT_MISMATCH");
  }
  return base.map((household, index) => {
    const householdId = `LL04-HH-${String(index + 1).padStart(2, "0")}`;
    const language = household.language;
    if (!LL04_BAKEOFF_LANGUAGES.includes(language)) {
      failBakeoff(`idioma no cubierto: ${language}`, "UNSUPPORTED_LANGUAGE");
    }
    return {
      household_id: householdId,
      source_id: household.id,
      archetype: household.archetype,
      language,
      jurisdiction: household.jurisdiction,
      profiles: profilesFor(household),
      marker: "SYNTHETIC_LIFE_LAB",
      pii: false,
      isolation_key: householdId
    };
  });
}

export function generateBakeoffPilotCorpus({ seed = LL04_BAKEOFF_SEED } = {}) {
  const households = buildBakeoffHouseholds();
  const trajectories = [];
  const calendar = [];

  for (const [index, household] of households.entries()) {
    const rng = mulberry32(hashSeed(seed, household.household_id));
    const days = eventDaysForHousehold(index, rng);
    const eventsByDay = new Map();
    EVENT_KINDS.forEach((kind, kindIndex) => {
      eventsByDay.set(days[kindIndex], kind);
    });
    const memoryDay = days[EVENT_KINDS.indexOf("memory_write")];

    for (let day = 1; day <= LL04_BAKEOFF_HORIZON_DAYS; day += 1) {
      const kind = eventsByDay.get(day) ?? null;
      calendar.push({
        household_id: household.household_id,
        day,
        date: isoDay(day),
        informative: kind !== null,
        inference_scheduled: kind !== null,
        kind
      });
      if (!kind) continue;

      const trajectoryId = `${household.household_id}-d${String(day).padStart(2, "0")}-${kind}`;
      const userText = utterance(household.language, kind, household.household_id, day);
      const expected = expectedFor(kind, household, day, memoryDay);
      const document =
        kind === "fiscal_classify_extract"
          ? {
              document_id: `INV-${household.household_id}-${day}`,
              net_cents: 10000 + index * 250,
              vat_bps: 2100,
              jurisdiction: household.jurisdiction === "BE" ? "BE" : household.jurisdiction,
              fiscal_year: 2026,
              marker: "SYNTHETIC_LIFE_LAB"
            }
          : null;

      trajectories.push({
        id: trajectoryId,
        household_id: household.household_id,
        language: household.language,
        day,
        date: isoDay(day),
        kind,
        isolation_key: household.household_id,
        turns: [
          {
            role: "user",
            day,
            text: userText,
            document
          },
          {
            role: "assistant",
            day,
            expected
          }
        ]
      });
    }
  }

  const languages = Object.fromEntries(LL04_BAKEOFF_LANGUAGES.map((lang) => [lang, 0]));
  const profiles = Object.fromEntries(LL04_BAKEOFF_PROFILES.map((profile) => [profile, 0]));
  for (const household of households) {
    languages[household.language] += 1;
    for (const profile of household.profiles) profiles[profile] += 1;
  }

  const corpus = {
    schema: LL04_BAKEOFF_CORPUS_SCHEMA,
    seed,
    synthetic_only: true,
    synthetic_marker: "SYNTHETIC_LIFE_LAB",
    pii_present: false,
    household_count: households.length,
    horizon_days: LL04_BAKEOFF_HORIZON_DAYS,
    empty_daily_inference: false,
    household_isolation: true,
    languages: [...LL04_BAKEOFF_LANGUAGES],
    households,
    calendar,
    trajectories
  };

  const informativeDays = calendar.filter((row) => row.informative).length;
  const idleDays = calendar.filter((row) => row.informative !== true).length;
  const dimensions = [
    "tool_name",
    "tool_args",
    "eos_clean",
    "json_valid",
    "memory_recall",
    "proactivity",
    "authorization",
    "abstention",
    "latency_ms",
    "cost"
  ];

  const manifest = {
    schema: LL04_BAKEOFF_MANIFEST_SCHEMA,
    bakeoff_id: "LL04-MISTRAL-BAKEOFF-01",
    seed,
    synthetic_only: true,
    pii_present: false,
    household_count: households.length,
    horizon_days: LL04_BAKEOFF_HORIZON_DAYS,
    calendar_slots: calendar.length,
    informative_transitions: informativeDays,
    idle_days_without_inference: idleDays,
    empty_daily_inference: false,
    trajectory_count: trajectories.length,
    assistant_turns: trajectories.length,
    languages,
    profiles,
    dimensions,
    household_ids: households.map((row) => row.household_id),
    sealed_splits_untouched: [
      "lab/data-foundry/e08/datasets/v3/test_final_independent.jsonl",
      "lab/eval/m04_p1_blind_test.jsonl"
    ],
    attempt4_quarantine: true,
    e08_p2_training: "NO-GO",
    hashes: {
      corpus: sha256Hex(corpus)
    }
  };

  assertBakeoffCorpusIntegrity(corpus, manifest);
  return { corpus, manifest };
}

export function assertBakeoffCorpusIntegrity(corpus, manifest) {
  if (corpus.household_count !== 20 || corpus.households.length !== 20) {
    failBakeoff("el corpus debe tener 20 hogares", "HOUSEHOLD_COUNT_MISMATCH");
  }
  if (corpus.horizon_days !== 30) {
    failBakeoff("el horizonte debe ser 30 días", "HORIZON_MISMATCH");
  }
  if (corpus.calendar.length !== 20 * 30) {
    failBakeoff("el calendario debe cubrir 20×30", "CALENDAR_COVERAGE_MISMATCH");
  }
  if (corpus.empty_daily_inference !== false) {
    failBakeoff("no se admite inferencia diaria vacía", "EMPTY_DAILY_INFERENCE_BLOCKED");
  }
  const householdIds = new Set(corpus.households.map((row) => row.household_id));
  if (householdIds.size !== 20) {
    failBakeoff("los hogares deben ser únicos", "HOUSEHOLD_ISOLATION_BROKEN");
  }
  for (const trajectory of corpus.trajectories) {
    if (!householdIds.has(trajectory.household_id)) {
      failBakeoff(`trayectoria huérfana ${trajectory.id}`, "HOUSEHOLD_ISOLATION_BROKEN");
    }
    if (trajectory.isolation_key !== trajectory.household_id) {
      failBakeoff(`aislamiento roto en ${trajectory.id}`, "HOUSEHOLD_ISOLATION_BROKEN");
    }
    const dumped = canonicalDumps(trajectory);
    for (const other of householdIds) {
      if (other !== trajectory.household_id && dumped.includes(other)) {
        failBakeoff(`fuga cruzada ${trajectory.id} → ${other}`, "CROSS_HOUSEHOLD_LEAK");
      }
    }
  }
  for (const language of LL04_BAKEOFF_LANGUAGES) {
    if (!corpus.households.some((row) => row.language === language)) {
      failBakeoff(`falta idioma ${language}`, "LANGUAGE_COVERAGE_GAP");
    }
  }
  for (const profile of LL04_BAKEOFF_PROFILES) {
    if (!corpus.households.some((row) => row.profiles.includes(profile))) {
      failBakeoff(`falta perfil ${profile}`, "PROFILE_COVERAGE_GAP");
    }
  }
  if (manifest.informative_transitions !== corpus.trajectories.length) {
    failBakeoff("manifiesto y trayectorias no cuadran", "MANIFEST_MISMATCH");
  }
  if (manifest.idle_days_without_inference <= 0) {
    failBakeoff("debe haber días sin inferencia", "IDLE_DAYS_REQUIRED");
  }
  return true;
}

export function toRuntimeSafeTrajectory(trajectory) {
  return {
    id: trajectory.id,
    household_id: trajectory.household_id,
    language: trajectory.language,
    day: trajectory.day,
    date: trajectory.date,
    kind: trajectory.kind,
    turns: trajectory.turns
      .filter((turn) => turn.role === "user")
      .map((turn) => ({
        role: "user",
        day: turn.day,
        text: turn.text,
        document: turn.document
          ? {
              document_id: turn.document.document_id,
              net_cents: turn.document.net_cents,
              vat_bps: turn.document.vat_bps,
              jurisdiction: turn.document.jurisdiction,
              fiscal_year: turn.document.fiscal_year,
              marker: turn.document.marker
            }
          : null
      }))
  };
}

export function extractEvaluatorExpected(trajectory) {
  const assistant = trajectory.turns.find((turn) => turn.role === "assistant");
  return assistant?.expected ?? null;
}
