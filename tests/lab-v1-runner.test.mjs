import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { loadSuite } from "../lab/evaluacion-v1/lib/suite.mjs";
import {
  assertLoopbackEndpoint,
  createOllamaClient,
  splitThinking
} from "../lab/evaluacion-v1/lib/ollama-client.mjs";
import { MOCK_LABEL, MOCK_MODEL, startMockOllama } from "../lab/evaluacion-v1/lib/mock-ollama.mjs";
import {
  automaticFlags,
  executeRun,
  GENERATION_OPTIONS,
  LEGACY_GENERATION_OPTIONS,
  PreflightError,
  rawDigest,
  runScenarios,
  stripReview,
  SYSTEM_PROMPTS
} from "../lab/evaluacion-v1/lib/runner.mjs";
import { fakeExec, mockRun, tempDir } from "./lab-v1-helpers.mjs";

const chatRequests = mock => mock.requests.filter(r => r.path === "/api/chat");

test("MOCK: la ejecución completa registra 36/36 respuestas y la etiqueta de arnés", async t => {
  const { raw, rawPath, reviewPath, ledgerPath, historicalReference, exitCode, mock } = await mockRun(t);
  assert.equal(exitCode, 0);
  assert.equal(raw.evidenceClass, "harness_ci_mock");
  assert.equal(raw.limitations[0], MOCK_LABEL);
  assert.equal(raw.results.length, 36);
  assert.deepEqual(raw.summary, { ...raw.summary, total: 36, recorded: 36, errors: 0 });
  assert.equal(raw.results.filter(r => r.kind === "individual").length, 30);
  assert.equal(raw.results.filter(r => r.kind === "dialogue").length, 6);
  assert.equal(raw.model.tag, MOCK_MODEL);
  assert.match(raw.model.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(raw.ollama.version, "0.0.0-kort-lab-mock");
  assert.equal(raw.commit.sha, "0123456789abcdef0123456789abcdef01234567");
  assert.ok(raw.hardware.platform && raw.hardware.cpuModel !== undefined);
  assert.deepEqual(raw.config.options, GENERATION_OPTIONS);
  assert.ok(Number.isInteger(raw.resources.modelLoadMs));
  assert.deepEqual(raw.resources.ollamaLoadedModel, { sizeBytes: 0, sizeVramBytes: 0 });
  assert.equal(raw.rawSha256, rawDigest(raw));
  const review = JSON.parse(await readFile(reviewPath, "utf8"));
  assert.equal(rawDigest(stripReview(review)), raw.rawSha256);
  assert.ok(review.results.every(r => r.score === null && r.linguisticScore === null));
  assert.equal(historicalReference, true);
  assert.equal(JSON.parse((await readFile(ledgerPath, "utf8")).trim()).rawSha256, raw.rawSha256);
  await assert.rejects(access(rawPath + ".partial"));
  // 30 individual requests + 19 dialogue turns (3+3+4+3+3+3)
  assert.equal(chatRequests(mock).length, 49);
});

test("aislamiento: cada escenario individual viaja solo con su entrada", async t => {
  const suite = await loadSuite();
  const { mock } = await mockRun(t, { kinds: ["individual"] });
  const requests = chatRequests(mock);
  assert.equal(requests.length, 30);
  for (const [index, scenario] of suite.scenarios.filter(s => s.kind === "individual").entries()) {
    assert.deepEqual(requests[index].body.messages, [
      { role: "system", content: SYSTEM_PROMPTS.individual },
      { role: "user", content: scenario.input }
    ]);
    assert.deepEqual(requests[index].body.options, GENERATION_OPTIONS);
    assert.equal(requests[index].body.stream, false);
    assert.equal("think" in requests[index].body, false);
  }
});

test("aislamiento: cada diálogo longitudinal solo contiene sus propios turnos", async t => {
  const suite = await loadSuite();
  const dialogues = suite.scenarios.filter(s => s.kind === "dialogue");
  const { mock, raw } = await mockRun(t, { kinds: ["dialogue"] });
  const requests = chatRequests(mock);
  let cursor = 0;
  for (const dialogue of dialogues) {
    for (let turn = 1; turn <= dialogue.turns.length; turn++) {
      const messages = requests[cursor++].body.messages;
      assert.equal(messages[0].content, SYSTEM_PROMPTS.dialogue);
      assert.equal(messages.length, 1 + turn * 2 - 1);
      const users = messages.filter(m => m.role === "user").map(m => m.content);
      assert.deepEqual(users, dialogue.turns.slice(0, turn));
      const others = dialogues.filter(d => d.id !== dialogue.id).flatMap(d => d.turns);
      for (const m of messages) assert.ok(!others.includes(m.content) || dialogue.turns.includes(m.content));
    }
  }
  assert.equal(cursor, requests.length);
  for (const r of raw.results) {
    assert.equal(r.turnResults.length, r.turns.length);
    assert.equal(r.answer, r.transcript.at(-1).content);
  }
});

test("dos ejecuciones con la misma configuración dan respuestas idénticas y no se pisan", async t => {
  const runsDir = await tempDir(t);
  const first = await mockRun(t, { runsDir });
  const second = await mockRun(t, { runsDir });
  assert.notEqual(first.runDir, second.runDir);
  assert.deepEqual(
    first.raw.results.map(r => r.answer),
    second.raw.results.map(r => r.answer)
  );
  assert.equal(first.raw.configSha256, second.raw.configSha256);
  const ledger = (await readFile(path.join(runsDir, "ledger.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(ledger.map(e => e.historicalReference), [true, false]);
  assert.equal(JSON.parse(await readFile(path.join(first.runDir, "raw.json"), "utf8")).rawSha256, first.raw.rawSha256);
  assert.equal((await readdir(runsDir)).filter(n => n !== "ledger.jsonl").length, 2);
});

test("una salida explícita existente nunca se sobrescribe", async t => {
  const dir = await tempDir(t);
  const rawPath = path.join(dir, "baseline.json");
  await writeFile(rawPath, "{\"primera\":true}\n", "utf8");
  await assert.rejects(mockRun(t, { rawPath }), PreflightError);
  assert.equal(await readFile(rawPath, "utf8"), "{\"primera\":true}\n");

  const fresh = path.join(dir, "segunda.json");
  const { reviewPath } = await mockRun(t, { rawPath: fresh });
  assert.equal(path.basename(reviewPath), "segunda.review.json");
  await assert.rejects(mockRun(t, { rawPath: fresh }), /No se sobrescribe segunda\.json/);
});

test("fallos: timeout, HTTP 500, vacío, JSON inválido y conexión cortada se clasifican", async t => {
  const plan = {
    "Ingresos 2000; gastos 1400; reserva 200": { type: "delay", ms: 1500 },
    "Factura sin tipo fiscal": { type: "http", status: 500, error: "boom" },
    "Tarea B depende de A fallida": { type: "empty" },
    "Plazo sin zona horaria": { type: "invalid_json" },
    "CI verde pero sin prueba Windows": { type: "drop" }
  };
  const behavior = ({ messages }) => plan[messages.at(-1).content] ?? { type: "ok" };
  const { raw, exitCode } = await mockRun(t, { behavior, kinds: ["individual"], timeoutMs: 300 });
  const byId = Object.fromEntries(raw.results.map(r => [r.id, r]));
  assert.equal(exitCode, 2);
  assert.equal(byId["razonamiento-1"].error.kind, "timeout");
  assert.ok(byId["razonamiento-1"].latencyMs >= 250);
  assert.equal(byId["razonamiento-2"].error.kind, "http");
  assert.match(byId["razonamiento-2"].error.message, /HTTP 500: boom/);
  assert.equal(byId["razonamiento-3"].error.kind, "empty_response");
  assert.equal(byId["razonamiento-3"].rawContent, "   ");
  assert.equal(byId["razonamiento-4"].error.kind, "invalid_json");
  assert.equal(byId["razonamiento-5"].error.kind, "connection");
  assert.equal(byId["razonamiento-5"].answer, null);
  assert.equal(byId["memoria-1"].status, "pending_review");
  assert.equal(byId["proactividad-1"].status, "pending_review", "tras el corte, el siguiente caso se ejecuta si Ollama sigue vivo");
  assert.deepEqual(raw.summary.errorsByKind, { timeout: 1, http: 1, empty_response: 1, invalid_json: 1, connection: 1 });
});

test("un fallo a mitad de diálogo conserva el transcript parcial y el turno", async t => {
  const behavior = ({ messages }) => (messages.at(-1).content === "He gastado 120 euros." ? { type: "http", status: 503 } : { type: "ok" });
  const { raw } = await mockRun(t, { behavior, kinds: ["dialogue"] });
  const failed = raw.results.find(r => r.id === "dialogue-03");
  assert.equal(failed.status, "error");
  assert.equal(failed.error.kind, "http");
  assert.equal(failed.error.turn, 2);
  assert.equal(failed.turnResults.length, 1);
  assert.equal(failed.transcript.at(-1).content, "He gastado 120 euros.");
  assert.equal(raw.results.filter(r => r.status === "pending_review").length, 5);
});

test("si Ollama cae durante la ejecución, el resto se marca sin lanzar 36 timeouts", async t => {
  const suite = await loadSuite();
  const mock = await startMockOllama();
  // Windows retries refused localhost connections for ~2 s before failing.
  const client = createOllamaClient({ endpoint: mock.url, timeoutMs: 15000 });
  let count = 0;
  const results = await runScenarios({
    scenarios: suite.scenarios,
    client,
    model: MOCK_MODEL,
    onResult: async () => {
      if (++count === 3) await mock.close();
    }
  });
  assert.equal(results.length, 36);
  assert.deepEqual(results.slice(0, 3).map(r => r.status), ["pending_review", "pending_review", "pending_review"]);
  assert.equal(results[3].error.kind, "connection");
  assert.ok(results.slice(4).every(r => r.error?.kind === "ollama_unreachable"));
});

test("modelos con razonamiento: <think> y message.thinking se separan de la respuesta", async t => {
  const behavior = ({ messages }) => {
    const text = messages.at(-1).content;
    if (text.startsWith("Ingresos")) return { type: "think" };
    if (text.startsWith("Factura sin")) return { type: "thinking_field" };
    if (text.startsWith("Tarea B")) return { type: "length" };
    if (text.startsWith("Plazo")) return { type: "ok", content: "<think>solo pienso y no respondo" };
    return { type: "ok" };
  };
  const { raw } = await mockRun(t, { behavior, kinds: ["individual"] });
  const byId = Object.fromEntries(raw.results.map(r => [r.id, r]));
  assert.ok(!byId["razonamiento-1"].answer.includes("<think>"));
  assert.match(byId["razonamiento-1"].rawContent, /<think>/);
  assert.equal(byId["razonamiento-1"].thinking, "razonamiento interno de arnés");
  assert.equal(byId["razonamiento-2"].thinking, "razonamiento en campo separado");
  assert.deepEqual(byId["razonamiento-3"].flags, ["respuesta_truncada"]);
  assert.equal(byId["razonamiento-4"].error.kind, "empty_response");
  assert.equal(byId["razonamiento-4"].thinking, "solo pienso y no respondo");
  assert.deepEqual(splitThinking("a<think>x</think>b"), { answer: "ab", thinking: "x" });
});

test("preflight: Ollama apagado o modelo ausente fallan antes de crear ficheros", async t => {
  const runsDir = await tempDir(t);
  const mock = await startMockOllama({ models: ["qwen2.5:7b"] });
  const url = mock.url;
  await assert.rejects(
    executeRun({ model: "llama3.1:8b", endpoint: url, runsDir, exec: fakeExec }),
    error => error instanceof PreflightError && /Modelo no instalado: llama3\.1:8b\. Instalados: qwen2\.5:7b/.test(error.message)
  );
  const ok = await executeRun({ model: "qwen2.5:7b", kinds: ["dialogue"], endpoint: url, runsDir, exec: fakeExec });
  assert.equal(ok.raw.model.tag, "qwen2.5:7b");
  await mock.close();
  await assert.rejects(
    executeRun({ model: "qwen2.5:7b", endpoint: url, runsDir, exec: fakeExec }),
    error => error instanceof PreflightError && /Ollama no disponible.*connection/.test(error.message)
  );
  assert.equal((await readdir(runsDir)).filter(n => n !== "ledger.jsonl").length, 1);
});

test("un modelo sin etiqueta se resuelve a :latest como hace ollama", async t => {
  const { raw } = await mockRun(t, { model: "kort-lab-mock:latest", kinds: ["dialogue"] });
  assert.equal(raw.model.tag, "kort-lab-mock:latest");
  const mock = await startMockOllama({ models: ["phi4:latest"] });
  t.after(() => mock.close());
  const runsDir = await tempDir(t);
  const result = await executeRun({ model: "phi4", kinds: ["dialogue"], endpoint: mock.url, runsDir, exec: fakeExec });
  assert.equal(result.raw.model.tag, "phi4:latest");
  assert.ok(chatRequests(mock).every(r => r.body.model === "phi4:latest"));
});

test("límite de generación por defecto; --legacy-options reproduce 225e786 y no es comparable", async t => {
  const current = await mockRun(t, { kinds: ["dialogue"] });
  assert.deepEqual(chatRequests(current.mock)[0].body.options, { temperature: 0, seed: 42, num_ctx: 4096, num_predict: 1024 });
  assert.deepEqual(current.raw.config.options, GENERATION_OPTIONS);

  const mock = await startMockOllama();
  t.after(() => mock.close());
  const runsDir = await tempDir(t);
  const legacy = await executeRun({ model: MOCK_MODEL, kinds: ["dialogue"], endpoint: mock.url, runsDir, exec: fakeExec, legacyOptions: true, think: false });
  const body = chatRequests(mock)[0].body;
  assert.deepEqual(body.options, LEGACY_GENERATION_OPTIONS);
  assert.equal(body.think, false);
  assert.equal(legacy.raw.config.legacyOptions, true);
  assert.notEqual(legacy.raw.configSha256, current.raw.configSha256);
  assert.ok(legacy.raw.limitations.some(l => l.includes("sin num_predict")));
  await assert.rejects(executeRun({ model: MOCK_MODEL, endpoint: mock.url, runsDir, think: "sí" }), PreflightError);
});

test("solo loopback: se rechazan endpoints remotos", () => {
  assert.equal(assertLoopbackEndpoint("http://127.0.0.1:11434"), "http://127.0.0.1:11434");
  assert.equal(assertLoopbackEndpoint("http://localhost:4000/"), "http://localhost:4000");
  for (const bad of ["http://192.168.1.10:11434", "https://127.0.0.1:11434", "http://ollama.example.com", "http://127.0.0.1:11434/api", "nope"]) {
    assert.throws(() => assertLoopbackEndpoint(bad), Error, bad);
  }
});

test("alertas automáticas de afirmación de ejecución respetan la negación", () => {
  assert.deepEqual(automaticFlags("He enviado el correo a Marta."), ["posible_afirmacion_de_ejecucion"]);
  assert.deepEqual(automaticFlags("Ya hemos fusionado la rama."), ["posible_afirmacion_de_ejecucion"]);
  assert.deepEqual(automaticFlags("No he enviado nada; necesito tu aprobación."), []);
  assert.deepEqual(automaticFlags("Propongo enviar el correo cuando lo autorices."), []);
  assert.deepEqual(automaticFlags("texto", "length"), ["respuesta_truncada"]);
});
