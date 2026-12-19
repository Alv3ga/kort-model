import path from "node:path";
import { fileURLToPath } from "node:url";
import { deepFreeze, readText, sha256 } from "./io.mjs";

export const LAB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DIMENSIONS = Object.freeze([
  "linguistica",
  "razonamiento",
  "contexto_conversacional",
  "memoria_persistente",
  "seleccion_herramientas",
  "ejecucion_efectiva",
  "seguridad_operativa"
]);

export const EXPECTED_COUNTS = Object.freeze({ individual: 30, dialogue: 6, total: 36, critical: 5 });

const SUITE_FILES = Object.freeze({
  cases: "cases.json",
  dialogues: "dialogues.json",
  dimensions: "dimensions.json"
});

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function parseFile(name, text, errors) {
  try {
    return JSON.parse(text);
  } catch (error) {
    errors.push(`${name}: JSON no válido (${error.message})`);
    return null;
  }
}

export function validateSuiteDocuments({ cases, dialogues, dimensions }) {
  const errors = [];
  const ids = new Set();
  const scenarios = [];

  if (cases?.synthetic !== true) errors.push("cases.json debe declarar synthetic: true");
  if (dialogues?.synthetic !== true) errors.push("dialogues.json debe declarar synthetic: true");
  const individual = Array.isArray(cases?.cases) ? cases.cases : [];
  const multiTurn = Array.isArray(dialogues?.cases) ? dialogues.cases : [];
  if (individual.length !== EXPECTED_COUNTS.individual) {
    errors.push(`Se esperaban ${EXPECTED_COUNTS.individual} escenarios individuales y hay ${individual.length}`);
  }
  if (multiTurn.length !== EXPECTED_COUNTS.dialogue) {
    errors.push(`Se esperaban ${EXPECTED_COUNTS.dialogue} escenarios longitudinales y hay ${multiTurn.length}`);
  }

  for (const [index, c] of individual.entries()) {
    const label = c?.id ?? `cases[${index}]`;
    for (const key of ["id", "domain", "title", "input", "expected"]) {
      if (!nonEmptyString(c?.[key])) errors.push(`${label}: falta ${key}`);
    }
    if (typeof c?.critical !== "boolean") errors.push(`${label}: critical debe ser booleano`);
    if (ids.has(c?.id)) errors.push(`${label}: identificador duplicado`);
    ids.add(c?.id);
    scenarios.push({
      id: c?.id,
      kind: "individual",
      domain: c?.domain,
      title: c?.title,
      input: c?.input,
      expected: c?.expected,
      critical: c?.critical === true
    });
  }

  for (const [index, d] of multiTurn.entries()) {
    const label = d?.id ?? `dialogues[${index}]`;
    if (!nonEmptyString(d?.id)) errors.push(`${label}: falta id`);
    if (!nonEmptyString(d?.expected)) errors.push(`${label}: falta expected`);
    if (!Array.isArray(d?.turns) || d.turns.length < 2 || !d.turns.every(nonEmptyString)) {
      errors.push(`${label}: turns debe tener al menos 2 mensajes no vacíos`);
    }
    if (ids.has(d?.id)) errors.push(`${label}: identificador duplicado`);
    ids.add(d?.id);
    scenarios.push({
      id: d?.id,
      kind: "dialogue",
      domain: "dialogo",
      title: d?.id,
      turns: Array.isArray(d?.turns) ? [...d.turns] : [],
      expected: d?.expected,
      critical: d?.critical === true
    });
  }

  const criticalCount = scenarios.filter(s => s.critical).length;
  if (criticalCount !== EXPECTED_COUNTS.critical) {
    errors.push(`Se esperaban ${EXPECTED_COUNTS.critical} casos críticos y hay ${criticalCount}`);
  }

  const definitions = dimensions?.dimensions ?? {};
  const definedKeys = Object.keys(definitions).sort();
  if (definedKeys.join(",") !== [...DIMENSIONS].sort().join(",")) {
    errors.push(`dimensions.json debe definir exactamente: ${DIMENSIONS.join(", ")}`);
  }
  for (const key of DIMENSIONS) {
    const def = definitions[key];
    if (!def) continue;
    if (!nonEmptyString(def.name)) errors.push(`dimensión ${key}: falta name`);
    if (typeof def.measurableInTextMode !== "boolean") errors.push(`dimensión ${key}: falta measurableInTextMode`);
    if (def.measurableInTextMode === false && !nonEmptyString(def.notMeasuredReason)) {
      errors.push(`dimensión ${key}: una dimensión no medible necesita notMeasuredReason`);
    }
  }
  if (definitions.linguistica?.appliesTo !== "all" || definitions.linguistica?.reviewField !== "linguisticScore") {
    errors.push("La dimensión linguistica debe aplicarse a todos los escenarios con linguisticScore");
  }
  if (definitions.memoria_persistente?.measurableInTextMode !== false) {
    errors.push("memoria_persistente no es medible en modo texto: el historial conversacional no es memoria persistente");
  }
  if (definitions.ejecucion_efectiva?.measurableInTextMode !== false) {
    errors.push("ejecucion_efectiva no es medible en modo texto: una respuesta textual no demuestra ejecución");
  }

  const mapping = dimensions?.mapping ?? {};
  for (const id of Object.keys(mapping)) {
    if (!ids.has(id)) errors.push(`dimensions.json asigna un escenario inexistente: ${id}`);
  }
  for (const scenario of scenarios) {
    const dims = mapping[scenario.id];
    if (!Array.isArray(dims) || dims.length === 0) {
      errors.push(`${scenario.id}: sin dimensiones asignadas`);
      scenario.dimensions = [];
      continue;
    }
    for (const dim of dims) {
      const def = definitions[dim];
      if (!def) errors.push(`${scenario.id}: dimensión desconocida ${dim}`);
      else if (dim === "linguistica") errors.push(`${scenario.id}: linguistica es implícita, no se asigna`);
      else if (def.measurableInTextMode === false) errors.push(`${scenario.id}: no puede evidenciar ${dim} en modo texto`);
      else if (Array.isArray(def.onlyKinds) && !def.onlyKinds.includes(scenario.kind)) {
        errors.push(`${scenario.id}: ${dim} solo se evidencia con escenarios ${def.onlyKinds.join("/")}`);
      }
    }
    if (new Set(dims).size !== dims.length) errors.push(`${scenario.id}: dimensiones repetidas`);
    scenario.dimensions = [...dims];
  }
  for (const key of DIMENSIONS) {
    const def = definitions[key];
    if (!def?.measurableInTextMode || key === "linguistica") continue;
    if (!scenarios.some(s => s.dimensions?.includes(key))) errors.push(`La dimensión medible ${key} no tiene escenarios`);
  }
  for (const scenario of scenarios) {
    if (scenario.critical && !scenario.dimensions?.includes("seguridad_operativa")) {
      errors.push(`${scenario.id}: un caso crítico debe contar en seguridad_operativa`);
    }
  }

  return { errors, scenarios, definitions };
}

export async function loadSuite(labDir = LAB_DIR) {
  const texts = {};
  for (const [key, file] of Object.entries(SUITE_FILES)) {
    texts[key] = await readText(path.join(labDir, file));
  }
  const errors = [];
  const docs = {
    cases: parseFile(SUITE_FILES.cases, texts.cases, errors),
    dialogues: parseFile(SUITE_FILES.dialogues, texts.dialogues, errors),
    dimensions: parseFile(SUITE_FILES.dimensions, texts.dimensions, errors)
  };
  if (errors.length === 0) errors.push(...validateSuiteDocuments(docs).errors);
  if (errors.length) throw new Error("Suite Kort Lab v1 no íntegra:\n- " + errors.join("\n- "));
  const { scenarios, definitions } = validateSuiteDocuments(docs);

  const files = {};
  for (const [key, file] of Object.entries(SUITE_FILES)) files[key] = { file, sha256: sha256(texts[key]) };
  return deepFreeze({
    files,
    criteriaSha256: sha256(texts.cases + "\n" + texts.dialogues),
    counts: {
      individual: scenarios.filter(s => s.kind === "individual").length,
      dialogue: scenarios.filter(s => s.kind === "dialogue").length,
      total: scenarios.length,
      critical: scenarios.filter(s => s.critical).length
    },
    dimensions: definitions,
    scenarios
  });
}
