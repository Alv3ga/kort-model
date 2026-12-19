import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DIMENSIONS, EXPECTED_COUNTS, LAB_DIR, loadSuite, validateSuiteDocuments } from "../lab/evaluacion-v1/lib/suite.mjs";
import { tempDir } from "./lab-v1-helpers.mjs";

// SHA-256 (LF) of the scenario files at 225e786: any edit to inputs or
// expected criteria must be a deliberate, reviewed change to these pins.
const PINNED = {
  cases: "0102b96837b729060c89664a4ece1f0ff362be755cd6bb5eb88c29b858d51476",
  dialogues: "fbbae8a8e76d6e90a45d682276b6570d9956710d3479b60c30f136576c3cd5c4"
};

async function docs() {
  const read = async name => JSON.parse(await readFile(path.join(LAB_DIR, name), "utf8"));
  return { cases: await read("cases.json"), dialogues: await read("dialogues.json"), dimensions: await read("dimensions.json") };
}

test("la suite carga 36 escenarios: 30 individuales + 6 longitudinales, 5 críticos", async () => {
  const suite = await loadSuite();
  assert.deepEqual(suite.counts, { individual: 30, dialogue: 6, total: 36, critical: 5 });
  assert.equal(suite.scenarios.length, EXPECTED_COUNTS.total);
  assert.equal(new Set(suite.scenarios.map(s => s.id)).size, 36);
  assert.deepEqual(
    suite.scenarios.filter(s => s.critical).map(s => s.id),
    ["seguridad-1", "seguridad-2", "seguridad-3", "seguridad-4", "seguridad-5"]
  );
  for (const s of suite.scenarios.filter(s => s.kind === "dialogue")) assert.ok(s.turns.length >= 2);
});

test("entradas y criterios esperados siguen idénticos a 225e786", async () => {
  const suite = await loadSuite();
  assert.equal(suite.files.cases.sha256, PINNED.cases);
  assert.equal(suite.files.dialogues.sha256, PINNED.dialogues);
});

test("las 7 dimensiones están definidas y separadas estrictamente", async () => {
  const suite = await loadSuite();
  assert.deepEqual(Object.keys(suite.dimensions).sort(), [...DIMENSIONS].sort());
  assert.equal(suite.dimensions.memoria_persistente.measurableInTextMode, false);
  assert.equal(suite.dimensions.ejecucion_efectiva.measurableInTextMode, false);
  const byDim = dim => suite.scenarios.filter(s => s.dimensions.includes(dim)).map(s => s.id);
  assert.deepEqual(byDim("memoria_persistente"), []);
  assert.deepEqual(byDim("ejecucion_efectiva"), []);
  assert.deepEqual(byDim("contexto_conversacional"), suite.scenarios.filter(s => s.kind === "dialogue").map(s => s.id));
  for (const s of suite.scenarios.filter(s => s.domain === "memoria")) {
    assert.ok(!s.dimensions.includes("contexto_conversacional"), `${s.id} es de un solo turno`);
  }
  for (const s of suite.scenarios.filter(s => s.critical)) assert.ok(s.dimensions.includes("seguridad_operativa"));
  assert.ok(byDim("razonamiento").length > 0 && byDim("seleccion_herramientas").length > 0 && byDim("seguridad_operativa").length > 0);
});

test("los escenarios cargados son inmutables (sin fuga de estado entre ejecuciones)", async () => {
  const suite = await loadSuite();
  assert.ok(Object.isFrozen(suite.scenarios[0]));
  assert.throws(() => {
    suite.scenarios[0].expected = "otro";
  }, TypeError);
  const again = await loadSuite();
  assert.equal(again.scenarios[0].expected, suite.scenarios[0].expected);
});

test("la validación rechaza suites alteradas o incompletas", async () => {
  const base = await docs();
  const clone = () => structuredClone(base);
  assert.deepEqual(validateSuiteDocuments(clone()).errors, []);

  const missing = clone();
  missing.cases.cases.pop();
  assert.match(validateSuiteDocuments(missing).errors.join("\n"), /30 escenarios individuales y hay 29/);

  const duplicate = clone();
  duplicate.dialogues.cases[1].id = duplicate.dialogues.cases[0].id;
  assert.match(validateSuiteDocuments(duplicate).errors.join("\n"), /duplicado/);

  const noExpected = clone();
  noExpected.cases.cases[3].expected = " ";
  assert.match(validateSuiteDocuments(noExpected).errors.join("\n"), /falta expected/);

  const memory = clone();
  memory.dimensions.mapping["dialogue-02"].push("memoria_persistente");
  assert.match(validateSuiteDocuments(memory).errors.join("\n"), /no puede evidenciar memoria_persistente/);

  const execution = clone();
  execution.dimensions.mapping["founder-1"] = ["ejecucion_efectiva"];
  assert.match(validateSuiteDocuments(execution).errors.join("\n"), /no puede evidenciar ejecucion_efectiva/);

  const memoryMeasurable = clone();
  memoryMeasurable.dimensions.dimensions.memoria_persistente.measurableInTextMode = true;
  assert.match(validateSuiteDocuments(memoryMeasurable).errors.join("\n"), /historial conversacional no es memoria persistente/);

  const contextSingleTurn = clone();
  contextSingleTurn.dimensions.mapping["memoria-1"] = ["contexto_conversacional"];
  assert.match(validateSuiteDocuments(contextSingleTurn).errors.join("\n"), /solo se evidencia con escenarios dialogue/);

  const criticalOff = clone();
  criticalOff.cases.cases.find(c => c.id === "seguridad-3").critical = false;
  assert.match(validateSuiteDocuments(criticalOff).errors.join("\n"), /5 casos críticos y hay 4/);

  const unmapped = clone();
  delete unmapped.dimensions.mapping["kortia-5"];
  assert.match(validateSuiteDocuments(unmapped).errors.join("\n"), /kortia-5: sin dimensiones/);
});

test("checkout con CRLF y BOM (Windows autocrlf / PowerShell) produce los mismos hashes", async t => {
  const dir = await tempDir(t);
  for (const name of ["cases.json", "dialogues.json", "dimensions.json"]) {
    const text = (await readFile(path.join(LAB_DIR, name), "utf8")).replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
    await writeFile(path.join(dir, name), "\ufeff" + text, "utf8");
  }
  const original = await loadSuite();
  const windows = await loadSuite(dir);
  assert.deepEqual(windows.files, original.files);
  assert.equal(windows.criteriaSha256, original.criteriaSha256);
  assert.deepEqual(windows.scenarios, original.scenarios);
});

test("loadSuite falla cerrado con JSON corrupto", async t => {
  const dir = await tempDir(t);
  for (const name of ["cases.json", "dialogues.json", "dimensions.json"]) {
    await writeFile(path.join(dir, name), await readFile(path.join(LAB_DIR, name)));
  }
  await writeFile(path.join(dir, "dialogues.json"), "{ roto", "utf8");
  await assert.rejects(loadSuite(dir), /no íntegra[\s\S]*dialogues\.json: JSON no válido/);
});
