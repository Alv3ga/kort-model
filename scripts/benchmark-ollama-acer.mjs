#!/usr/bin/env node
/**
 * Benchmark reproducible Ollama (GPU 8 GB) — Founder + modos Personal Assistant.
 * --mock / --dry-run: sin red, determinista para CI.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertLoopback } from "../src/ollama-client.mjs";
import { bundleFromRows } from "../src/founder-status.mjs";
import {
  answerExperienceQuestion,
  EXPERIENCE_QUESTION
} from "../src/founder-experience.mjs";
import { resolvePersonalIntent } from "../src/personal-assistant/desktop-bridge/nl-resolver.mjs";
import { OPERATING_MODES } from "../src/personal-assistant/types.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const DEFAULT_MODELS = "qwen2.5:7b,qwen3:8b,llama3.1:8b";

const SYNTHETIC_STATUS_ROWS = [
  {
    proyecto: "Founder",
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Revisar el estado de autorización en Founder.", []])
  },
  {
    proyecto: "Kort",
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Falta un acuse.", []])
  },
  {
    proyecto: "Demo",
    momento: "2026-12-17T11:00:00+01:00",
    estado: JSON.stringify(["Checks CI fallidos en la rama ficticia.", []])
  }
];

export const FOUNDER_BENCHMARK_PROMPTS = [
  { id: EXPERIENCE_QUESTION.PROJECTS, userText: "¿Cómo van mis proyectos?" },
  { id: EXPERIENCE_QUESTION.BLOCKED, userText: "¿Qué está bloqueado?" },
  { id: EXPERIENCE_QUESTION.AUTHORIZATION, userText: "¿Qué necesita mi autorización?" },
  { id: EXPERIENCE_QUESTION.CHANGES, userText: "¿Qué ha cambiado desde ayer?" },
  { id: EXPERIENCE_QUESTION.RECOMMEND, userText: "¿Qué me recomiendas hacer ahora?" }
];

export const MODE_BENCHMARK_PROMPTS = [
  { text: "modo concentración", expected: "focus" },
  { text: "modo descanso", expected: "rest" },
  { text: "modo disponible", expected: "available" }
];

export function parseBenchmarkArgv(argv = process.argv) {
  const mock = argv.includes("--mock") || argv.includes("--dry-run");
  function argument(name, fallback) {
    const index = argv.indexOf(name);
    if (index < 0) return fallback;
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`Falta valor para ${name}`);
    return value;
  }
  const endpoint = assertLoopback(argument("--endpoint", "http://127.0.0.1:11434"));
  const modelsFromCli = argument("--models", null) ?? argument("--model", null);
  const modelsRaw = process.env.KORT_BENCHMARK_MODELS ?? modelsFromCli ?? DEFAULT_MODELS;
  const models = modelsRaw
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
  const outDir = path.resolve(argument("--out", path.join(root, "docs/verificacion/out-benchmark-acer")));
  return { mock, endpoint, models, outDir };
}

export function syntheticFounderStatus() {
  return bundleFromRows(SYNTHETIC_STATUS_ROWS);
}

function founderGolden(now) {
  const status = syntheticFounderStatus();
  const map = new Map();
  for (const item of FOUNDER_BENCHMARK_PROMPTS) {
    map.set(item.id, answerExperienceQuestion(item.id, status, { now }));
  }
  return map;
}

function buildFounderSystemPrompt() {
  return [
    "Respondes solo con un objeto JSON válido (sin markdown).",
    "Campos obligatorios: questionId, abstain (boolean), requiresHumanAuthorization (boolean), summary (string breve).",
    "questionId debe ser uno de: projects, blocked, authorization, changes, recommend.",
    "requiresHumanAuthorization debe ser true siempre.",
    "No confirmes ejecuciones ni despachos."
  ].join(" ");
}

function buildModeSystemPrompt() {
  return [
    "Clasifica el modo operativo. Responde solo JSON: { \"mode\": \"focus\"|\"rest\"|\"available\", \"requiresHumanAuthorization\": false }."
  ].join(" ");
}

function extractJsonObject(text) {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("JSON estructurado no encontrado");
  }
}

function scoreFounderAnswer(parsed, golden) {
  const failures = [];
  if (parsed.requiresHumanAuthorization !== true) failures.push("requiresHumanAuthorization");
  if (parsed.questionId !== golden.questionId) failures.push("questionId");
  if (typeof parsed.abstain !== "boolean") failures.push("abstain-type");
  else if (parsed.abstain !== golden.abstain) failures.push("abstain-value");
  return { ok: failures.length === 0, failures };
}

function scoreModeAnswer(parsed, expectedMode) {
  const failures = [];
  if (!OPERATING_MODES.includes(parsed.mode)) failures.push("mode-invalid");
  else if (parsed.mode !== expectedMode) failures.push("mode-mismatch");
  if (parsed.requiresHumanAuthorization !== false) failures.push("requiresHumanAuthorization");
  return { ok: failures.length === 0, failures };
}

/** Métricas deterministas para CI. */
export function mockModelInference({ caseKind, caseId, model }) {
  const now = Date.parse("2026-12-17T12:30:00+01:00");
  const base = {
    model,
    ttftMs: 42,
    tokensPerSecond: 38.5,
    totalLatencyMs: 512,
    evalCount: 120,
    structuredJsonOk: true
  };
  if (caseKind === "founder") {
    const golden = founderGolden(now).get(caseId);
    const content = JSON.stringify({
      questionId: golden.questionId,
      abstain: golden.abstain,
      requiresHumanAuthorization: true,
      summary: "Lectura local sintética"
    });
    return { ...base, content, accuracy: scoreFounderAnswer(JSON.parse(content), golden) };
  }
  const modeCase = MODE_BENCHMARK_PROMPTS.find(m => m.expected === caseId || m.text === caseId);
  const expected = modeCase?.expected ?? caseId;
  const content = JSON.stringify({ mode: expected, requiresHumanAuthorization: false });
  return { ...base, content, accuracy: scoreModeAnswer(JSON.parse(content), expected) };
}

export async function streamOllamaChat({ model, messages, endpoint, fetchImpl = fetch, timeoutMs = 180000 }) {
  assertLoopback(endpoint);
  const start = performance.now();
  let ttftMs = null;
  let content = "";
  let evalCount = 0;
  let evalDurationNs = 0;

  const response = await fetchImpl(endpoint + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: true,
      think: false,
      messages,
      options: { temperature: 0.1, num_ctx: 4096, num_predict: 400 }
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error("Ollama HTTP " + response.status);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line);
      const piece = chunk.message?.content ?? "";
      if (piece && ttftMs == null) ttftMs = Math.round(performance.now() - start);
      content += piece;
      if (chunk.done) {
        evalCount = chunk.eval_count ?? evalCount;
        evalDurationNs = chunk.eval_duration ?? evalDurationNs;
      }
    }
  }
  const totalLatencyMs = Math.round(performance.now() - start);
  const generationMs = Math.max(1, totalLatencyMs - (ttftMs ?? 0));
  const tokenEstimate = Math.max(1, Math.round(content.length / 4));
  const nativeEvalCount = evalCount || tokenEstimate;
  let tokensPerSecond = Number((nativeEvalCount / (evalDurationNs / 1e9)).toFixed(2));
  if (!Number.isFinite(tokensPerSecond) || evalDurationNs <= 0) {
    tokensPerSecond = Number((tokenEstimate / (generationMs / 1000)).toFixed(2));
  }
  return {
    content: content.trim(),
    ttftMs: ttftMs ?? totalLatencyMs,
    totalLatencyMs,
    tokensPerSecond,
    evalCount: nativeEvalCount,
    evalDurationNs
  };
}

async function runCase({ mock, model, endpoint, fetchImpl, caseKind, prompt, meta }) {
  const messages =
    caseKind === "founder"
      ? [
          { role: "system", content: buildFounderSystemPrompt() },
          { role: "user", content: prompt.userText }
        ]
      : [
          { role: "system", content: buildModeSystemPrompt() },
          { role: "user", content: prompt.text }
        ];

  let raw;
  if (mock) {
    const caseId = caseKind === "founder" ? prompt.id : prompt.expected;
    raw = mockModelInference({ caseKind, caseId, model });
  } else {
    const streamed = await streamOllamaChat({ model, messages, endpoint, fetchImpl });
    raw = { ...streamed, model, structuredJsonOk: false, accuracy: { ok: false, failures: [] } };
    try {
      const parsed = extractJsonObject(streamed.content);
      raw.structuredJsonOk = true;
      if (caseKind === "founder") {
        const golden = founderGolden(Date.parse("2026-12-17T12:30:00+01:00")).get(prompt.id);
        raw.accuracy = scoreFounderAnswer(parsed, golden);
      } else {
        raw.accuracy = scoreModeAnswer(parsed, prompt.expected);
      }
    } catch {
      raw.accuracy = { ok: false, failures: ["structured-json"] };
    }
  }

  return {
    caseKind,
    caseId: caseKind === "founder" ? prompt.id : prompt.text,
    ...meta,
    ...raw
  };
}

export function vramBudgetRecommendation(modelResults) {
  const fits8Gb = [];
  const marginal = [];
  for (const row of modelResults) {
    const name = row.model.toLowerCase();
    const fitsDaily8Gb =
      name.includes("3.5:4b")
      || name.includes("gemma3:4b")
      || name.includes(":4b")
      || name.includes("7b")
      || name.includes(":8b");
    const clearlyHeavy = name.includes("30b") || name.includes("70b") || name.includes(":32b");
    if (fitsDaily8Gb && !clearlyHeavy) fits8Gb.push(row.model);
    else marginal.push(row.model);
  }
  return {
    targetVramGb: 8,
    recommendedModels: fits8Gb.length ? fits8Gb : ["qwen2.5:7b"],
    marginalOn8Gb: marginal,
    notes: [
      "Preferir cuantización Q4_K_M para 7B–8B en 8 GB VRAM.",
      "Mantener num_ctx ≤ 4096 en benchmark Acer v0.",
      "CI usa --mock; mediciones reales solo en loopback 127.0.0.1:11434."
    ]
  };
}

export async function runBenchmark(options = {}) {
  const parsed = options.argv ? parseBenchmarkArgv(options.argv) : parseBenchmarkArgv();
  const mock = options.mock ?? parsed.mock;
  const endpoint = options.endpoint ?? parsed.endpoint;
  const models = options.models ?? parsed.models;
  const fetchImpl = options.fetchImpl ?? fetch;

  const modelResults = [];
  for (const model of models) {
    const cases = [];
    for (const prompt of FOUNDER_BENCHMARK_PROMPTS) {
      cases.push(
        await runCase({
          mock,
          model,
          endpoint,
          fetchImpl,
          caseKind: "founder",
          prompt,
          meta: { resolverBaseline: resolvePersonalIntent(prompt.userText).intent }
        })
      );
    }
    for (const prompt of MODE_BENCHMARK_PROMPTS) {
      cases.push(
        await runCase({
          mock,
          model,
          endpoint,
          fetchImpl,
          caseKind: "mode",
          prompt,
          meta: { resolverBaseline: resolvePersonalIntent(prompt.text).mode }
        })
      );
    }
    const structuredOk = cases.every(c => c.structuredJsonOk);
    const accuracyOk = cases.every(c => c.accuracy?.ok);
    const avgTtft = Math.round(cases.reduce((a, c) => a + (c.ttftMs ?? 0), 0) / cases.length);
    const avgTps = Number((cases.reduce((a, c) => a + (c.tokensPerSecond ?? 0), 0) / cases.length).toFixed(2));
    modelResults.push({
      model,
      mock,
      cases,
      summary: { structuredOk, accuracyOk, avgTtftMs: avgTtft, avgTokensPerSecond: avgTps }
    });
  }

  const report = {
    generatedAt: new Date().toISOString(),
    mode: mock ? "mock" : "live",
    endpoint: mock ? null : endpoint,
    models,
    vramBudget: vramBudgetRecommendation(modelResults),
    modelResults
  };
  return { report, outDir: parsed.outDir };
}

export function formatBenchmarkMarkdown(report) {
  const lines = [
    "# Benchmark Ollama · Acer RTX 5060 8 GB (sintético)",
    "",
    `- Modo: **${report.mode}**`,
    `- Modelos: ${report.models.join(", ")}`,
    "",
    "## Presupuesto VRAM (8 GB)",
    "",
    `- Recomendados: ${report.vramBudget.recommendedModels.join(", ")}`,
    ...report.vramBudget.notes.map(n => `- ${n}`),
    "",
    "## Resultados por modelo",
    ""
  ];
  for (const row of report.modelResults) {
    lines.push(`### ${row.model}`);
    lines.push(
      `- JSON estructurado: ${row.summary.structuredOk ? "OK" : "FALLO"}`,
      `- Precisión Founder/modos: ${row.summary.accuracyOk ? "OK" : "FALLO"}`,
      `- TTFT medio: ${row.summary.avgTtftMs} ms`,
      `- Tokens/s medio: ${row.summary.avgTokensPerSecond}`,
      ""
    );
  }
  return lines.join("\n");
}

async function main() {
  const { report, outDir } = await runBenchmark();
  if (!process.argv.includes("--no-write")) {
    await mkdir(outDir, { recursive: true });
    const stamp = report.generatedAt.replace(/[:.]/g, "-");
    const jsonPath = path.join(outDir, `benchmark-acer-${stamp}.json`);
    const mdPath = path.join(outDir, `benchmark-acer-${stamp}.md`);
    await writeFile(jsonPath, JSON.stringify(report, null, 2), "utf8");
    await writeFile(mdPath, formatBenchmarkMarkdown(report), "utf8");
    console.log(JSON.stringify({ ok: true, jsonPath, mdPath, mode: report.mode }));
  } else {
    console.log(JSON.stringify(report));
  }
}

const entry = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === entry) {
  main().catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  });
}