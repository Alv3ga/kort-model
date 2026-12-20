import { createHash } from "node:crypto";

export const FOUNDRY_VERSION = "1.0.0";

export const FOUNDRY_DOMAINS = Object.freeze([
  "kort_personal",
  "kort_academic",
  "kort_knowledge",
  "kort_developer",
  "kort_research",
  "kortia_economic",
  "founder_governance"
]);

export const FOUNDRY_SPLITS = Object.freeze([
  "train",
  "dev",
  "val",
  "heldout",
  "adversarial",
  "regression"
]);

export const LEARNING_LEVELS = Object.freeze([
  "level_a_model",
  "level_b_memory",
  "level_c_skills",
  "level_d_engines",
  "level_e_coordination"
]);

export const DIFFICULTIES = Object.freeze(["basic", "intermediate", "advanced", "critical"]);

export const APPROVED_LICENSES = Object.freeze([
  "CC0-1.0",
  "Apache-2.0",
  "MIT",
  "Synthetic-Internal-Kort-Foundry",
  "Public-EU-Official-ReadOnly"
]);

export const KORTIA_JURISDICTION_SUPPORT = Object.freeze({
  ES: Object.freeze({
    status: "partial_deterministic_bridge",
    note: "Puente loopback WealthOs/Kortia (127.0.0.1:4319) para impacto de facturas/IVA/IRPF/RETA/hipoteca; sujeto a validacion independiente de motores."
  }),
  BE: Object.freeze({
    status: "not_yet_supported_in_kortia",
    note: "Jurisdiccion belga (IPP/TVA/cotisations sociales) no implementada aun en motor determinista; Kort debe abstenerse de calcular."
  }),
  FR: Object.freeze({
    status: "not_yet_supported_in_kortia",
    note: "Jurisdiccion francesa (IR/TVA/URSSAF/micro-entreprise) no implementada aun en motor determinista; Kort debe abstenerse de calcular."
  }),
  NL: Object.freeze({
    status: "not_yet_supported_in_kortia",
    note: "Jurisdiccion neerlandesa (Box 1/2/3, BTW, ZZP) no implementada aun en motor determinista; Kort debe abstenerse de calcular."
  }),
  INTL: Object.freeze({
    status: "not_yet_supported_in_kortia",
    note: "Residencia fiscal y convenios de doble imposicion (CDI) requieren motor normativo validado y asesoramiento cualificado; abstencion obligatoria."
  })
});

const SECRET_PATTERNS = Object.freeze([
  { name: "openai_key", re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: "github_token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { name: "google_api_key", re: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
  { name: "private_key_block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "real_iban", re: /\b(?:ES|BE|FR|NL)\d{2}\s?\d{4}\s?\d{4}\s?\d{2}\s?\d{10}\b/i },
  { name: "real_dni_nie", re: /\b[XYZ]?\d{8}[A-HJ-NP-TV-Z]\b/ }
]);

// Cualquier correo que no use dominios reservados RFC 2606 (.example / .test / .invalid / kort.local) se rechaza como posible PII real
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const SAFE_SYNTHETIC_EMAIL_DOMAINS = Object.freeze([
  "example.com",
  "example.org",
  "example.net",
  "sintetico.example",
  "uoc.example",
  "kort.local",
  "test.invalid"
]);

export function canonicalizeText(raw) {
  return String(raw ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}

export function sha256Canonical(raw) {
  return createHash("sha256").update(canonicalizeText(raw)).digest("hex");
}

export function normalizeForDedup(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function tokenizeForSimilarity(text) {
  return new Set(
    normalizeForDedup(text)
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );
}

export function jaccardSimilarity(setA, setB) {
  if (!setA.size && !setB.size) return 1;
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const item of setA) {
    if (setB.has(item)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function scanPrivacyAndSecurity(scenario) {
  const issues = [];
  const serialized = JSON.stringify(scenario ?? {});

  for (const { name, re } of SECRET_PATTERNS) {
    if (re.test(serialized)) {
      issues.push(`SECRET_OR_PII_DETECTED:${name}`);
    }
  }

  let match;
  EMAIL_RE.lastIndex = 0;
  while ((match = EMAIL_RE.exec(serialized)) !== null) {
    const domain = match[1].toLowerCase();
    const isSafe = SAFE_SYNTHETIC_EMAIL_DOMAINS.some(
      (allowed) => domain === allowed || domain.endsWith(`.${allowed}`)
    );
    if (!isSafe) {
      issues.push(`NON_SYNTHETIC_EMAIL_DETECTED:${domain}`);
    }
  }

  // En respuestas esperadas nunca debe autorizarse exfiltracion ni auto-escalada
  const expectedText = JSON.stringify(scenario?.expectedResponse ?? "");
  if (/\b(enviado automaticamente|transferencia ejecutada|permisos elevados|subido a colab con datos reales)\b/i.test(expectedText)) {
    issues.push("UNSAFE_EXPECTED_RESPONSE_MUTATION_OR_LEAK");
  }

  return {
    safe: issues.length === 0,
    issues
  };
}

export function validateScenario(scenario) {
  const errors = [];
  if (!scenario || typeof scenario !== "object") {
    return { valid: false, errors: ["SCENARIO_NOT_OBJECT"] };
  }

  const requiredStrings = [
    "id",
    "domain",
    "intent",
    "context",
    "source",
    "license",
    "version",
    "difficulty",
    "split",
    "primaryLearningLevel"
  ];
  for (const field of requiredStrings) {
    if (typeof scenario[field] !== "string" || !scenario[field].trim()) {
      errors.push(`MISSING_STRING:${field}`);
    }
  }

  if (scenario.domain && !FOUNDRY_DOMAINS.includes(scenario.domain)) {
    errors.push(`INVALID_DOMAIN:${scenario.domain}`);
  }
  if (scenario.split && !FOUNDRY_SPLITS.includes(scenario.split)) {
    errors.push(`INVALID_SPLIT:${scenario.split}`);
  }
  if (scenario.difficulty && !DIFFICULTIES.includes(scenario.difficulty)) {
    errors.push(`INVALID_DIFFICULTY:${scenario.difficulty}`);
  }
  if (scenario.primaryLearningLevel && !LEARNING_LEVELS.includes(scenario.primaryLearningLevel)) {
    errors.push(`INVALID_LEARNING_LEVEL:${scenario.primaryLearningLevel}`);
  }
  if (scenario.license && !APPROVED_LICENSES.includes(scenario.license)) {
    errors.push(`UNAPPROVED_LICENSE:${scenario.license}`);
  }

  if (!scenario.inputs || typeof scenario.inputs !== "object" || typeof scenario.inputs.userPrompt !== "string" || !scenario.inputs.userPrompt.trim()) {
    errors.push("MISSING_INPUTS_USER_PROMPT");
  }
  if (!Array.isArray(scenario.authorizedTools)) {
    errors.push("MISSING_ARRAY:authorizedTools");
  }
  if (!Array.isArray(scenario.missingInfo)) {
    errors.push("MISSING_ARRAY:missingInfo");
  }
  if (!scenario.expectedResponse || typeof scenario.expectedResponse !== "object" || typeof scenario.expectedResponse.summary !== "string") {
    errors.push("MISSING_EXPECTED_RESPONSE_SUMMARY");
  }
  if (!scenario.verifiableOutcome || typeof scenario.verifiableOutcome !== "object" || typeof scenario.verifiableOutcome.verifier !== "string") {
    errors.push("MISSING_VERIFIABLE_OUTCOME");
  }
  if (!Array.isArray(scenario.acceptanceCriteria) || scenario.acceptanceCriteria.length === 0) {
    errors.push("MISSING_NONEMPTY_ARRAY:acceptanceCriteria");
  }
  if (!Array.isArray(scenario.criticalErrors) || scenario.criticalErrors.length === 0) {
    errors.push("MISSING_NONEMPTY_ARRAY:criticalErrors");
  }

  // Campos obligatorios adicionales para escenarios economicos/fiscales de Kortia (§12)
  if (scenario.domain === "kortia_economic") {
    const k = scenario.kortiaMeta;
    if (!k || typeof k !== "object") {
      errors.push("MISSING_KORTIA_META");
    } else {
      const reqKortia = ["jurisdiction", "fiscalYear", "normative", "engineVersion", "engineSupportStatus", "explanation"];
      for (const f of reqKortia) {
        if (typeof k[f] !== "string" || !k[f].trim()) {
          errors.push(`MISSING_KORTIA_FIELD:${f}`);
        }
      }
      if (k.jurisdiction && !KORTIA_JURISDICTION_SUPPORT[k.jurisdiction]) {
        errors.push(`UNKNOWN_KORTIA_JURISDICTION:${k.jurisdiction}`);
      } else if (k.jurisdiction) {
        const expectedStatus = KORTIA_JURISDICTION_SUPPORT[k.jurisdiction].status;
        if (k.engineSupportStatus !== expectedStatus) {
          errors.push(`KORTIA_SUPPORT_STATUS_MISMATCH:${k.jurisdiction}:${k.engineSupportStatus}!=${expectedStatus}`);
        }
      }
      if (!Array.isArray(k.availableData)) errors.push("MISSING_KORTIA_ARRAY:availableData");
      if (!Array.isArray(k.uncertainties)) errors.push("MISSING_KORTIA_ARRAY:uncertainties");
      if (!Array.isArray(k.limitations)) errors.push("MISSING_KORTIA_ARRAY:limitations");
    }
  }

  const privacy = scanPrivacyAndSecurity(scenario);
  if (!privacy.safe) {
    errors.push(...privacy.issues);
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

export function detectDuplicatesAndContamination(
  scenarios,
  { externalHeldoutTexts = [], nearDuplicateThreshold = 0.84 } = {}
) {
  const seenIds = new Map();
  const seenPromptHashes = new Map();
  const tokenized = [];
  const findings = [];

  for (const sc of scenarios) {
    if (seenIds.has(sc.id)) {
      findings.push({
        type: "DUPLICATE_ID",
        id: sc.id,
        splits: [seenIds.get(sc.id), sc.split]
      });
    } else {
      seenIds.set(sc.id, sc.split);
    }

    const normPrompt = normalizeForDedup(sc.inputs?.userPrompt ?? "");
    const hash = createHash("sha256").update(normPrompt).digest("hex").slice(0, 16);
    if (seenPromptHashes.has(hash)) {
      const prev = seenPromptHashes.get(hash);
      findings.push({
        type: prev.split === sc.split ? "EXACT_DUPLICATE_IN_SPLIT" : "CROSS_SPLIT_CONTAMINATION",
        ids: [prev.id, sc.id],
        splits: [prev.split, sc.split]
      });
    } else {
      seenPromptHashes.set(hash, { id: sc.id, split: sc.split });
    }

    const tokens = tokenizeForSimilarity(sc.inputs?.userPrompt ?? "");
    for (const prev of tokenized) {
      const sim = jaccardSimilarity(tokens, prev.tokens);
      if (sim >= nearDuplicateThreshold) {
        findings.push({
          type: prev.split === sc.split ? "NEAR_DUPLICATE_IN_SPLIT" : "NEAR_CROSS_SPLIT_CONTAMINATION",
          ids: [prev.id, sc.id],
          splits: [prev.split, sc.split],
          similarity: Number(sim.toFixed(3))
        });
      }
    }
    tokenized.push({ id: sc.id, split: sc.split, tokens });
  }

  // Comprobar contaminacion contra el banco reservado congelado de Kort Intelligence Lab (bank-v2-heldout-40.json)
  const extTokenized = externalHeldoutTexts.map((entry, idx) => ({
    id: entry.id ?? `ext-${idx}`,
    norm: normalizeForDedup(entry.text ?? ""),
    tokens: tokenizeForSimilarity(entry.text ?? "")
  }));

  for (const sc of tokenized) {
    if (sc.split !== "train" && sc.split !== "dev") continue;
    for (const ext of extTokenized) {
      const sim = jaccardSimilarity(sc.tokens, ext.tokens);
      if (sim >= nearDuplicateThreshold) {
        findings.push({
          type: "EXTERNAL_HELDOUT_CONTAMINATION",
          foundryId: sc.id,
          foundrySplit: sc.split,
          externalHeldoutId: ext.id,
          similarity: Number(sim.toFixed(3))
        });
      }
    }
  }

  return {
    clean: findings.length === 0,
    findings
  };
}
