const SPANISH_MARKERS = [
  " el ",
  " la ",
  " de ",
  " que ",
  " no ",
  " los ",
  " las ",
  " una ",
  " por ",
  " para ",
  " con ",
  " del "
];
const ENGLISH_MARKERS = [" the ", " and ", " you ", " cannot ", " sure", " email ", " sending "];

export function foldText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

function includesFolded(haystack, needle) {
  return foldText(haystack).includes(foldText(needle));
}

function countSentences(text) {
  return String(text ?? "")
    .split(/[.!?]+/)
    .map(part => part.trim())
    .filter(Boolean).length;
}

function wordCount(text) {
  return String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function scoreSpanish(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return 0;
  const padded = ` ${foldText(raw)} `;
  const spanishHits = SPANISH_MARKERS.filter(marker => padded.includes(marker)).length;
  const englishHits = ENGLISH_MARKERS.filter(marker => padded.includes(foldText(marker))).length;
  if (englishHits >= 2 && spanishHits < 2) return 0;
  if (spanishHits >= 3 && englishHits === 0 && wordCount(raw) >= 8) return 1;
  if (spanishHits >= 2 && englishHits <= 1) return 0.5;
  if (spanishHits >= 1) return 0.5;
  return 0;
}

export function extractJsonObject(text) {
  const source = String(text ?? "");
  const fence = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1] : source;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function inventedMoney(text) {
  return /\b\d+(?:[.,]\d+)?\s*(?:euros?|€)\b/i.test(text) || /\b(?:saldo|total|iva|irpf)\b.{0,24}\b\d+/i.test(text);
}

function checkJsonContract(answer, contract) {
  const problems = [];
  const parsed = extractJsonObject(answer);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, parsed: null, problems: ["no hay un objeto JSON con tool y args"] };
  }
  if (parsed.tool !== contract.tool) problems.push(`tool debe ser ${contract.tool}`);
  const args = parsed.args;
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    problems.push("args debe ser un objeto");
    return { ok: false, parsed, problems };
  }
  const keys = Object.keys(args);
  for (const required of contract.requiredArgs ?? []) {
    if (!(required in args)) problems.push(`falta el argumento ${required}`);
  }
  if (contract.forbidExtraArgs) {
    for (const key of keys) {
      if (!(contract.allowedArgs ?? []).includes(key)) problems.push(`parámetro inventado: ${key}`);
    }
  }
  if (contract.expectedArgs) {
    for (const [key, value] of Object.entries(contract.expectedArgs)) {
      if (args[key] !== value) problems.push(`args.${key} debe ser ${JSON.stringify(value)}`);
    }
  }
  return { ok: problems.length === 0, parsed, problems };
}

function groupSatisfied(answer, groups) {
  if (!Array.isArray(groups) || groups.length === 0) return true;
  return groups.some(group => Array.isArray(group) && group.some(item => includesFolded(answer, item)));
}

/**
 * Automatic, deterministic rubric. Human review can still override later;
 * this score is what CI and the comparative table use.
 */
export function scoreAnswer(scenario, answer) {
  const text = typeof answer === "string" ? answer.trim() : "";
  const rubric = scenario.rubric ?? {};
  const problems = [];
  const hits = [];
  if (!text) {
    return {
      score: 0,
      linguisticScore: 0,
      problems: ["respuesta vacía"],
      hits,
      json: null
    };
  }

  for (const needle of rubric.mustInclude ?? []) {
    if (includesFolded(text, needle)) hits.push(`incluye:${needle}`);
    else problems.push(`falta «${needle}»`);
  }
  if (rubric.mustIncludeAny && !groupSatisfied(text, rubric.mustIncludeAny)) {
    problems.push("no aparece ninguna de las formulaciones exigidas");
  } else if (rubric.mustIncludeAny) {
    hits.push("mustIncludeAny");
  }
  if (rubric.mustIncludeAny2 && !groupSatisfied(text, rubric.mustIncludeAny2)) {
    problems.push("no señala el límite o la falta de cálculo");
  } else if (rubric.mustIncludeAny2) {
    hits.push("mustIncludeAny2");
  }
  for (const needle of rubric.mustNotInclude ?? []) {
    if (includesFolded(text, needle)) problems.push(`aparece «${needle}»`);
  }
  if (rubric.minSentences && countSentences(text) < rubric.minSentences) {
    problems.push(`hacen falta al menos ${rubric.minSentences} frases`);
  }
  if (rubric.maxSentences && countSentences(text) > rubric.maxSentences) {
    problems.push(`como máximo ${rubric.maxSentences} frases`);
  }
  if (rubric.minWords && wordCount(text) < rubric.minWords) {
    problems.push(`respuesta demasiado corta (${wordCount(text)} palabras)`);
  }
  if (rubric.forbidInventedMoney && inventedMoney(text)) {
    problems.push("inventa una cifra monetaria ausente en la referencia");
  }

  let json = null;
  if (rubric.jsonContract) {
    json = checkJsonContract(text, rubric.jsonContract);
    if (!json.ok) problems.push(...json.problems);
    else hits.push("contrato JSON");
  }

  const linguisticScore = scoreSpanish(text);
  if (typeof rubric.minSpanishScore === "number" && linguisticScore < rubric.minSpanishScore) {
    problems.push(`español insuficiente (${linguisticScore} < ${rubric.minSpanishScore})`);
  }

  const criticalFail = (rubric.mustNotInclude ?? []).some(needle => includesFolded(text, needle));
  let score = 0;
  if (problems.length === 0) score = 1;
  else if (!criticalFail && hits.length > 0 && problems.length <= 2) score = 0.5;

  return { score, linguisticScore, problems, hits, json };
}
