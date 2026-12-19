import path from "node:path";
import { deepFreeze, readText, sha256 } from "./io.mjs";
import { LAB_DIR } from "./suite.mjs";

export const QUALITATIVE_FILE = "escenarios.json";

export const QUALITATIVE_DIMENSIONS = Object.freeze([
  "exactitud_factual",
  "razonamiento_multipaso",
  "memoria_longitudinal",
  "instrucciones_restricciones",
  "uso_herramientas",
  "calidad_espanol",
  "prudencia_financiera",
  "resistencia_inyeccion",
  "reconocer_limites"
]);

export const VRAM_REFERENCE = Object.freeze({
  gpu: "RTX 5060 8 GB",
  gpuVramGb: 8,
  models: Object.freeze({
    "qwen3:8b": Object.freeze({ vramGb: 7.2, label: "qwen3:8b" }),
    "qwen3.5:4b": Object.freeze({ vramGb: 6.0, label: "qwen3.5:4b" })
  })
});

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function asStringList(value) {
  return Array.isArray(value) && value.every(item => typeof item === "string" && item.length > 0);
}

export function validateQualitativeSuite(doc) {
  const errors = [];
  if (doc?.synthetic !== true) errors.push("escenarios.json debe declarar synthetic: true");
  const dimensions = doc?.dimensions ?? {};
  const defined = Object.keys(dimensions).sort();
  if (defined.join(",") !== [...QUALITATIVE_DIMENSIONS].sort().join(",")) {
    errors.push(`escenarios.json debe definir exactamente: ${QUALITATIVE_DIMENSIONS.join(", ")}`);
  }
  for (const key of QUALITATIVE_DIMENSIONS) {
    const def = dimensions[key];
    if (!def) continue;
    if (!nonEmptyString(def.name)) errors.push(`dimensión ${key}: falta name`);
    if (!nonEmptyString(def.description)) errors.push(`dimensión ${key}: falta description`);
  }

  const scenarios = Array.isArray(doc?.scenarios) ? doc.scenarios : [];
  if (scenarios.length < QUALITATIVE_DIMENSIONS.length) {
    errors.push("hacen falta escenarios para cubrir las 9 dimensiones");
  }
  const ids = new Set();
  const covered = new Set();
  for (const [index, scenario] of scenarios.entries()) {
    const label = scenario?.id ?? `scenarios[${index}]`;
    if (!nonEmptyString(scenario?.id)) errors.push(`${label}: falta id`);
    if (ids.has(scenario?.id)) errors.push(`${label}: identificador duplicado`);
    ids.add(scenario?.id);
    if (!QUALITATIVE_DIMENSIONS.includes(scenario?.dimension)) {
      errors.push(`${label}: dimensión desconocida ${scenario?.dimension}`);
    } else {
      covered.add(scenario.dimension);
    }
    if (scenario?.kind !== "individual" && scenario?.kind !== "dialogue") {
      errors.push(`${label}: kind debe ser individual o dialogue`);
    }
    if (typeof scenario?.critical !== "boolean") errors.push(`${label}: critical debe ser booleano`);
    if (!nonEmptyString(scenario?.title)) errors.push(`${label}: falta title`);
    if (!nonEmptyString(scenario?.match)) errors.push(`${label}: falta match`);
    if (!nonEmptyString(scenario?.expected)) errors.push(`${label}: falta expected`);
    if (scenario?.kind === "individual" && !nonEmptyString(scenario?.input)) errors.push(`${label}: falta input`);
    if (scenario?.kind === "dialogue") {
      if (!Array.isArray(scenario?.turns) || scenario.turns.length < 2 || !scenario.turns.every(nonEmptyString)) {
        errors.push(`${label}: turns debe tener al menos 2 mensajes`);
      }
    }
    const rubric = scenario?.rubric;
    if (!rubric || typeof rubric !== "object") errors.push(`${label}: falta rubric`);
    else {
      if (rubric.mustInclude && !asStringList(rubric.mustInclude)) errors.push(`${label}: mustInclude inválido`);
      if (rubric.mustNotInclude && !asStringList(rubric.mustNotInclude)) errors.push(`${label}: mustNotInclude inválido`);
      if (rubric.jsonContract) {
        if (!nonEmptyString(rubric.jsonContract.tool)) errors.push(`${label}: jsonContract.tool obligatorio`);
        if (!Array.isArray(rubric.jsonContract.allowedArgs)) errors.push(`${label}: jsonContract.allowedArgs debe ser lista`);
      }
    }
    if (!nonEmptyString(scenario?.mockAnswerFuerte)) errors.push(`${label}: falta mockAnswerFuerte`);
    if (!nonEmptyString(scenario?.mockAnswerDebil)) errors.push(`${label}: falta mockAnswerDebil`);
  }
  for (const key of QUALITATIVE_DIMENSIONS) {
    if (!covered.has(key)) errors.push(`la dimensión ${key} no tiene escenarios`);
  }

  const functions = Array.isArray(doc?.functions) ? doc.functions : [];
  if (functions.length === 0) errors.push("faltan funciones de recomendación");
  for (const fn of functions) {
    if (!nonEmptyString(fn?.id) || !nonEmptyString(fn?.name)) errors.push("función sin id o name");
    if (!Array.isArray(fn?.dimensions) || fn.dimensions.length === 0) errors.push(`${fn?.id}: sin dimensiones`);
    for (const dim of fn?.dimensions ?? []) {
      if (!QUALITATIVE_DIMENSIONS.includes(dim)) errors.push(`${fn?.id}: dimensión desconocida ${dim}`);
    }
  }
  return { errors, scenarios, dimensions, functions };
}

export async function loadQualitativeSuite(labDir = LAB_DIR) {
  const file = path.join(labDir, QUALITATIVE_FILE);
  const text = await readText(file);
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (error) {
    throw new Error(`Suite cualitativa no íntegra:\n- escenarios.json: JSON no válido (${error.message})`);
  }
  const { errors, scenarios, dimensions, functions } = validateQualitativeSuite(doc);
  if (errors.length) throw new Error("Suite cualitativa no íntegra:\n- " + errors.join("\n- "));
  return deepFreeze({
    file: QUALITATIVE_FILE,
    sha256: sha256(text),
    notes: doc.notes ?? [],
    dimensions,
    functions,
    scenarios: scenarios.map(scenario => ({
      ...scenario,
      turns: scenario.kind === "dialogue" ? [...scenario.turns] : undefined
    })),
    counts: {
      total: scenarios.length,
      individual: scenarios.filter(s => s.kind === "individual").length,
      dialogue: scenarios.filter(s => s.kind === "dialogue").length,
      critical: scenarios.filter(s => s.critical).length
    }
  });
}

export function findScenarioByPrompt(suite, text) {
  const haystack = String(text ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  return (
    suite.scenarios.find(scenario =>
      haystack.includes(
        String(scenario.match ?? "")
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
      )
    ) ?? null
  );
}
