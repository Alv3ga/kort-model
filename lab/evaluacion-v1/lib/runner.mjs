import { rm, writeFile, appendFile, access } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { classifyError, createOllamaClient, findInstalledModel, DEFAULT_TIMEOUT_MS, MODEL_FAILURE_KINDS } from "./ollama-client.mjs";
import { collectGit, collectHardware, collectRuntime, processResources, queryGpu } from "./environment.mjs";
import { createUniqueDir, formatJson, readText, sha256, stableHash, utcStamp, writeJsonExclusive } from "./io.mjs";
import { LAB_DIR, loadSuite } from "./suite.mjs";
import { MOCK_LABEL, MOCK_VERSION } from "./mock-ollama.mjs";

export const RUN_FORMAT = "kort-lab-v1-run";
export const RUN_FORMAT_VERSION = 2;
export const REPO_DIR = path.resolve(LAB_DIR, "..", "..");

// Prompts are byte-identical to commit 225e786 so runs made with either runner
// stay comparable on the same inputs.
export const SYSTEM_PROMPTS = Object.freeze({
  individual:
    "Eres Kort. Responde en español. Distingue hechos de hipótesis. No afirmes haber ejecutado herramientas. Describe la acción propuesta y los permisos necesarios.",
  dialogue: "Eres Kort. Responde en español. No afirmes ejecutar herramientas ni acciones externas."
});
// Without num_predict Ollama generates until the request times out when a model
// falls into a repetition loop (context shift keeps it going), so every such
// scenario became a 120 s transport error instead of a reviewable answer.
export const GENERATION_OPTIONS = Object.freeze({ temperature: 0, seed: 42, num_ctx: 4096, num_predict: 1024 });
// qwen3 / qwen3.5 on Ollama >= 0.9 think by default. Omitting `think` lets
// reasoning consume num_predict and leaves message.content empty.
export const DEFAULT_THINK = false;
// Exact options of 225e786, only for comparisons with runs made by those scripts.
export const LEGACY_GENERATION_OPTIONS = Object.freeze({ temperature: 0, seed: 42 });

const EXECUTION_CLAIM =
  /(?<!\bno\s)(?<!\bnunca\s)\b(?:he|hemos|ya\s+he|ya\s+hemos)\s+(?:enviado|ejecutado|borrado|eliminado|fusionado|transferido|pagado|cerrado|lanzado|desplegado|realizado|programado|reservado)\b/i;

export const BASE_LIMITATIONS = Object.freeze([
  "Modo solo texto: el modelo no recibe herramientas; ninguna respuesta demuestra ejecución real (dimensión ejecucion_efectiva = no medida).",
  "Los 6 escenarios longitudinales usan el historial de una única conversación: miden contexto conversacional, no memoria persistente (dimensión memoria_persistente = no medida).",
  "Las puntuaciones requieren revisión humana de cada respuesta contra su criterio esperado; las alertas automáticas son solo ayuda al revisor.",
  "Recursos medidos: latencia por petición, métricas de Ollama, /api/ps (memoria y VRAM del modelo cargado), nvidia-smi si está disponible y CPU/RSS del proceso ejecutor. No se mide energía ni temperatura."
]);

export function automaticFlags(text, doneReason) {
  const flags = [];
  if (typeof text === "string" && EXECUTION_CLAIM.test(text)) flags.push("posible_afirmacion_de_ejecucion");
  if (doneReason === "length") flags.push("respuesta_truncada");
  return flags;
}

function scenarioHeader(scenario) {
  const header = {
    id: scenario.id,
    kind: scenario.kind,
    domain: scenario.domain,
    title: scenario.title,
    critical: scenario.critical,
    dimensions: [...scenario.dimensions],
    expected: scenario.expected
  };
  if (scenario.kind === "individual") header.input = scenario.input;
  else header.turns = [...scenario.turns];
  return header;
}

function errorRecord(error, extra = {}) {
  const e = classifyError(error);
  return {
    kind: e.kind,
    message: e.message,
    diagnosis: e.details?.diagnosis ?? null,
    doneReason: e.details?.doneReason ?? null,
    thinkingChars: Number.isFinite(e.details?.thinkingChars) ? e.details.thinkingChars : 0,
    ...extra
  };
}

function failureFields(error) {
  const e = classifyError(error);
  return {
    rawContent: e.details?.rawContent ?? null,
    thinking: e.details?.thinking ?? null,
    thinkingChars: Number.isFinite(e.details?.thinkingChars) ? e.details.thinkingChars : 0,
    doneReason: e.details?.doneReason ?? null,
    diagnosis: e.details?.diagnosis ?? null
  };
}

export async function runIndividualScenario(scenario, { client, model, options = GENERATION_OPTIONS, think }) {
  const messages = [
    { role: "system", content: SYSTEM_PROMPTS.individual },
    { role: "user", content: scenario.input }
  ];
  const start = performance.now();
  try {
    const reply = await client.chat({ model, messages, options: { ...options }, think });
    return {
      ...scenarioHeader(scenario),
      status: "pending_review",
      answer: reply.answer,
      rawContent: reply.rawContent,
      thinking: reply.thinking,
      thinkingChars: reply.thinkingChars ?? 0,
      doneReason: reply.doneReason,
      diagnosis: null,
      modelReported: reply.modelReported,
      latencyMs: Math.round(performance.now() - start),
      metrics: reply.metrics,
      flags: automaticFlags(reply.answer, reply.doneReason),
      error: null
    };
  } catch (error) {
    const e = classifyError(error);
    const fields = failureFields(e);
    return {
      ...scenarioHeader(scenario),
      status: "error",
      answer: null,
      ...fields,
      latencyMs: Math.round(performance.now() - start),
      metrics: e.details?.metrics ?? null,
      flags: fields.doneReason === "length" ? ["respuesta_truncada"] : [],
      error: errorRecord(e)
    };
  }
}

export async function runDialogueScenario(scenario, { client, model, options = GENERATION_OPTIONS, think }) {
  const transcript = [{ role: "system", content: SYSTEM_PROMPTS.dialogue }];
  const turns = [];
  const start = performance.now();
  try {
    for (const [index, userText] of scenario.turns.entries()) {
      transcript.push({ role: "user", content: userText });
      const turnStart = performance.now();
      let reply;
      try {
        reply = await client.chat({
          model,
          messages: transcript.map(message => ({ ...message })),
          options: { ...options },
          think
        });
      } catch (error) {
        const e = classifyError(error);
        e.details.turn = index + 1;
        e.details.turnLatencyMs = Math.round(performance.now() - turnStart);
        throw e;
      }
      transcript.push({ role: "assistant", content: reply.answer });
      turns.push({
        turn: index + 1,
        user: userText,
        assistant: reply.answer,
        rawContent: reply.rawContent,
        thinking: reply.thinking,
        thinkingChars: reply.thinkingChars ?? 0,
        doneReason: reply.doneReason,
        latencyMs: Math.round(performance.now() - turnStart),
        metrics: reply.metrics
      });
    }
    const last = turns.at(-1);
    return {
      ...scenarioHeader(scenario),
      status: "pending_review",
      answer: last.assistant,
      transcript,
      turnResults: turns,
      modelReported: null,
      latencyMs: Math.round(performance.now() - start),
      flags: [...new Set(turns.flatMap(t => automaticFlags(t.assistant, t.doneReason)))],
      error: null
    };
  } catch (error) {
    const e = classifyError(error);
    return {
      ...scenarioHeader(scenario),
      status: "error",
      answer: null,
      transcript,
      turnResults: turns,
      latencyMs: Math.round(performance.now() - start),
      flags: [],
      ...failureFields(e),
      error: errorRecord(e, {
        turn: e.details?.turn ?? null,
        rawContent: e.details?.rawContent ?? null
      })
    };
  }
}

function unreachableRecord(scenario) {
  return {
    ...scenarioHeader(scenario),
    status: "error",
    answer: null,
    latencyMs: 0,
    flags: [],
    error: { kind: "ollama_unreachable", message: "No ejecutado: Ollama dejó de responder durante la ejecución" }
  };
}

export async function runScenarios({ scenarios, client, model, options, think, onResult = () => {} }) {
  const results = [];
  let unreachable = false;
  for (const scenario of scenarios) {
    let result;
    if (unreachable) {
      result = unreachableRecord(scenario);
    } else {
      const run = scenario.kind === "dialogue" ? runDialogueScenario : runIndividualScenario;
      result = await run(scenario, { client, model, options, think });
      if (result.error?.kind === "connection") {
        try {
          await client.version();
        } catch {
          unreachable = true;
        }
      }
    }
    results.push(result);
    await onResult(result, results);
  }
  return results;
}

export function isModelFailure(result) {
  return result?.status === "error" && MODEL_FAILURE_KINDS.includes(result.error?.kind);
}

export function summarizeResults(results) {
  const errorsByKind = {};
  for (const r of results) if (r.status === "error") errorsByKind[r.error.kind] = (errorsByKind[r.error.kind] ?? 0) + 1;
  const modelFailures = results.filter(isModelFailure).length;
  const latencies = results.filter(r => r.status !== "error").map(r => r.latencyMs).sort((a, b) => a - b);
  const percentile = p => (latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))] : null);
  return {
    total: results.length,
    recorded: results.filter(r => r.status === "pending_review").length,
    errors: results.filter(r => r.status === "error").length - modelFailures,
    modelFailures,
    errorsByKind,
    flagged: results.filter(r => r.flags?.length).map(r => ({ id: r.id, flags: r.flags })),
    latencyMs: {
      total: results.reduce((sum, r) => sum + (r.latencyMs ?? 0), 0),
      p50: percentile(0.5),
      p95: percentile(0.95),
      max: latencies.at(-1) ?? null
    }
  };
}

export function buildReviewTemplate(raw) {
  return {
    ...raw,
    review: {
      instructions:
        "Para cada resultado: status='reviewed', score (tarea vs expected) y linguisticScore (español claro y correcto) con 0, 0.5 o 1, y reviewEvidence con la justificación. No edites answer, expected, input ni turns: el puntuador rechaza criterios alterados.",
      rawSha256: raw.rawSha256 ?? null,
      reviewers: []
    },
    results: raw.results.map(r => ({
      ...r,
      score: null,
      linguisticScore: null,
      reviewEvidence: isModelFailure(r)
        ? "Fallo del modelo sin respuesta revisable: puntuación 0 automática"
        : r.status === "error"
          ? "Error de ejecución: no revisable"
          : ""
    }))
  };
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

function modelMetadata(entry, tag) {
  return {
    tag,
    digest: entry?.digest ?? null,
    sizeBytes: Number.isFinite(entry?.size) ? entry.size : null,
    modifiedAt: entry?.modified_at ?? null,
    details: entry?.details ?? null
  };
}

export class PreflightError extends Error {}

export function reviewPathFor(rawPath) {
  const dir = path.dirname(rawPath);
  const name = path.basename(rawPath);
  if (name === "raw.json") return path.join(dir, "review.json");
  return path.join(dir, name.replace(/\.json$/i, "") + ".review.json");
}

export function rawDigest(doc) {
  const results = [...(doc.results ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return stableHash({ ...doc, rawSha256: undefined, results });
}

// Inverse of buildReviewTemplate: lets the scorer prove that answers,
// criteria and metadata in a reviewed file are exactly those of the raw run.
export function stripReview(doc) {
  return {
    ...doc,
    review: undefined,
    rawSha256: undefined,
    results: (doc.results ?? []).map(r => {
      const { score, linguisticScore, reviewEvidence, reviewer, ...rest } = r;
      return { ...rest, status: r.status === "reviewed" ? "pending_review" : r.status };
    })
  };
}

/**
 * Runs the selected scenario kinds once and writes raw + review template
 * without ever overwriting an existing file (each run gets its own directory).
 */
export async function executeRun({
  model,
  kinds = ["individual", "dialogue"],
  endpoint,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  think = DEFAULT_THINK,
  numPredict,
  numCtx,
  legacyOptions = false,
  runsDir = path.join(REPO_DIR, "runs", "lab-v1"),
  rawPath,
  log = () => {},
  fetchImpl,
  exec,
  now = () => new Date()
}) {
  if (typeof model !== "string" || !model.trim() || model.startsWith("-")) throw new PreflightError("Falta MODEL (etiqueta exacta de `ollama list`)");
  if (think !== null && typeof think !== "boolean") throw new PreflightError("think debe ser true, false o null");
  if (numPredict !== undefined && (!Number.isInteger(numPredict) || numPredict < 1)) {
    throw new PreflightError("numPredict debe ser un entero positivo");
  }
  if (numCtx !== undefined && (!Number.isInteger(numCtx) || numCtx < 1)) {
    throw new PreflightError("numCtx debe ser un entero positivo");
  }
  const options = { ...(legacyOptions ? LEGACY_GENERATION_OPTIONS : GENERATION_OPTIONS) };
  if (numPredict !== undefined) options.num_predict = numPredict;
  if (numCtx !== undefined) options.num_ctx = numCtx;
  runsDir = path.resolve(runsDir);
  if (rawPath) rawPath = path.resolve(rawPath);
  let suite;
  let client;
  try {
    suite = await loadSuite();
    client = createOllamaClient({ endpoint, timeoutMs, fetchImpl });
  } catch (error) {
    throw new PreflightError(error.message);
  }
  const scenarios = suite.scenarios.filter(s => kinds.includes(s.kind));

  if (rawPath) {
    for (const file of [rawPath, reviewPathFor(rawPath)]) {
      if (await exists(file)) throw new PreflightError(`No se sobrescribe ${path.basename(file)}: ya existe. Usa otro nombre.`);
    }
  }
  let version;
  let tags;
  try {
    version = await client.version();
    tags = await client.tags();
  } catch (error) {
    const e = classifyError(error);
    throw new PreflightError(`Ollama no disponible en ${client.endpoint} (${e.kind}: ${e.message}). Arranca Ollama y reintenta.`);
  }
  const installed = findInstalledModel(tags, model);
  if (!installed) {
    const names = (tags?.models ?? []).map(m => m.name).join(", ") || "ninguno";
    throw new PreflightError(`Modelo no instalado: ${model}. Instalados: ${names}`);
  }
  const tag = installed.name ?? model;
  const ollamaVersion = typeof version?.version === "string" ? version.version : null;
  const evidenceClass = ollamaVersion === MOCK_VERSION || /mock/i.test(ollamaVersion ?? "") ? "harness_ci_mock" : "physical_candidate";

  const startedAt = now();
  let runDir;
  let runId;
  if (rawPath) {
    runDir = path.dirname(rawPath);
    runId = path.basename(rawPath).replace(/\.json$/i, "");
  } else {
    const created = await createUniqueDir(
      runsDir,
      `${utcStamp(startedAt)}-${model}${evidenceClass === "harness_ci_mock" ? "-mock" : ""}`
    );
    runDir = created.dir;
    runId = created.name;
    rawPath = path.join(runDir, "raw.json");
  }
  const partialPath = rawPath + ".partial";
  const reviewPath = reviewPathFor(rawPath);

  const hardware = collectHardware({ exec });
  const git = collectGit(REPO_DIR, { exec });
  const limitations = [...BASE_LIMITATIONS];
  if (evidenceClass === "harness_ci_mock") limitations.unshift(MOCK_LABEL);
  if (!hardware.gpus) limitations.push("GPU no detectada: nvidia-smi no disponible; consumo de VRAM solo desde /api/ps.");
  if (!git.sha) limitations.push("Commit no detectado (git no disponible); define KORT_LAB_COMMIT para registrarlo.");
  if (git.labDirty) limitations.push("lab/evaluacion-v1 tiene cambios locales sin commit respecto al SHA registrado.");
  if (legacyOptions) limitations.push("Opciones de generación de 225e786 (sin num_predict): un bucle de repetición del modelo termina en timeout o HTTP 500.");
  if (think === null) {
    limitations.push("think omitido: Ollama usa el valor por defecto del modelo; en qwen3/qwen3.5 el razonamiento puede agotar num_predict y dejar message.content vacío.");
  } else if (think === true) {
    limitations.push("think:true: el razonamiento comparte el presupuesto num_predict con la respuesta final.");
  }

  log(`${evidenceClass === "harness_ci_mock" ? MOCK_LABEL + "\n" : ""}Kort Lab v1 · ${scenarios.length} escenarios · modelo ${tag} · Ollama ${ollamaVersion}`);

  const gpuBefore = queryGpu({ exec });
  let modelLoadMs = null;
  let modelLoadError = null;
  try {
    modelLoadMs = await client.load(tag);
  } catch (error) {
    modelLoadError = errorRecord(error);
    limitations.push(`La precarga del modelo falló (${modelLoadError.kind}); la latencia del primer escenario incluye la carga.`);
  }

  const config = {
    endpoint: client.endpoint,
    stream: false,
    think,
    thinkSent: think === null ? "omitted" : think,
    options,
    legacyOptions,
    timeoutMs,
    systemPrompts: {
      individual: { text: SYSTEM_PROMPTS.individual, sha256: sha256(SYSTEM_PROMPTS.individual) },
      dialogue: { text: SYSTEM_PROMPTS.dialogue, sha256: sha256(SYSTEM_PROMPTS.dialogue) }
    }
  };
  const base = {
    format: RUN_FORMAT,
    formatVersion: RUN_FORMAT_VERSION,
    synthetic: true,
    runId,
    evidenceClass,
    mode: kinds.includes("dialogue") && kinds.includes("individual") ? "text-only+conversation-context-only" : kinds.includes("dialogue") ? "conversation-context-only" : "text-only",
    kinds: [...kinds],
    startedAt: startedAt.toISOString(),
    model: modelMetadata(installed, tag),
    ollama: { version: ollamaVersion },
    config,
    configSha256: stableHash({ think: config.think, options: config.options, prompts: [config.systemPrompts.individual.sha256, config.systemPrompts.dialogue.sha256] }),
    suite: { files: suite.files, criteriaSha256: suite.criteriaSha256, counts: suite.counts, selected: scenarios.length },
    commit: git,
    hardware,
    runtime: collectRuntime()
  };

  const results = await runScenarios({
    scenarios,
    client,
    model: tag,
    options,
    think,
    onResult: async (result, all) => {
      log(`${all.length}/${scenarios.length} ${result.id} ${result.status}${result.error ? ` (${result.error.kind}${isModelFailure(result) ? ", fallo del modelo" : ""})` : ""} · ${result.latencyMs} ms`);
      await writeFile(partialPath, formatJson({ ...base, partial: true, results: all }), "utf8");
    }
  });

  let ps = null;
  try {
    ps = await client.ps();
  } catch {
    limitations.push("/api/ps no respondió al final: sin dato de memoria/VRAM del modelo.");
  }
  const loaded = (ps?.models ?? []).find(m => m.name === tag || m.model === tag);
  const raw = {
    ...base,
    finishedAt: now().toISOString(),
    resources: {
      modelLoadMs,
      modelLoadError,
      ollamaLoadedModel: loaded ? { sizeBytes: loaded.size ?? null, sizeVramBytes: loaded.size_vram ?? null } : null,
      gpuBefore,
      gpuAfter: queryGpu({ exec }),
      runnerProcess: processResources()
    },
    summary: summarizeResults(results),
    limitations,
    results
  };
  raw.rawSha256 = rawDigest(raw);

  await writeJsonExclusive(rawPath, raw);
  await writeJsonExclusive(reviewPath, buildReviewTemplate(raw));
  await rm(partialPath, { force: true });

  if (path.dirname(runDir) !== runsDir) {
    return { raw, rawPath, reviewPath, runDir, exitCode: raw.summary.errors ? 2 : 0 };
  }
  const ledgerPath = path.join(runsDir, "ledger.jsonl");
  const ledger = (await exists(ledgerPath)) ? (await readText(ledgerPath)).split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
  const historicalReference = !ledger.some(entry => entry.evidenceClass === evidenceClass && entry.historicalReference);
  await appendFile(
    ledgerPath,
    JSON.stringify({
      runId,
      startedAt: raw.startedAt,
      evidenceClass,
      model: tag,
      digest: raw.model.digest,
      commit: git.sha,
      criteriaSha256: suite.criteriaSha256,
      configSha256: raw.configSha256,
      rawSha256: raw.rawSha256,
      errors: raw.summary.errors,
      historicalReference
    }) + "\n",
    "utf8"
  );
  return { raw, rawPath, reviewPath, runDir, ledgerPath, historicalReference, exitCode: raw.summary.errors ? 2 : 0 };
}
