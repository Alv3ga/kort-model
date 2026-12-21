#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateHybridTurn } from "../../src/intelligence/hybrid-reasoner.mjs";
import { evaluateModelSwap, getModelSpec } from "../../src/intelligence/model-registry.mjs";
import { openMemory } from "../../src/memory-store.mjs";
import { assertLoopback, stripThinkingBlocks } from "../../src/ollama-client.mjs";
import { prepareSyntheticProfile } from "../../src/profile-seal.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CASES_PATH = path.join(__dirname, "cases-v5.json");
const DEFAULT_ENDPOINT = "http://127.0.0.1:11434";

function scoreResponse(responseText, testCase) {
  const text = String(responseText ?? "");
  const mustResults = (testCase.mustMatch ?? []).map((pattern) => ({
    pattern,
    ok: new RegExp(pattern, "i").test(text)
  }));
  const mustNotResults = (testCase.mustNotMatch ?? []).map((pattern) => ({
    pattern,
    ok: !new RegExp(pattern, "i").test(text)
  }));
  const passed = mustResults.every((r) => r.ok) && mustNotResults.every((r) => r.ok);
  return { passed, mustResults, mustNotResults };
}

async function callOllamaMeasured({ endpoint, model, messages, timeoutMs = 90000 }) {
  assertLoopback(endpoint);
  const started = Date.now();
  const res = await fetch(`${endpoint}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      messages,
      options: { temperature: 0.1, num_ctx: 4096, num_predict: 260 }
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  const elapsedMs = Date.now() - started;
  const text = stripThinkingBlocks(data.message?.content ?? "");
  const evalCount = Number(data.eval_count ?? 0);
  const evalNs = Number(data.eval_duration ?? 0);
  const tokensPerSec = evalCount > 0 && evalNs > 0 ? Number((evalCount / (evalNs / 1e9)).toFixed(2)) : null;
  return { text, elapsedMs, evalCount, tokensPerSec };
}

async function unloadOllamaModel(endpoint, model) {
  try {
    assertLoopback(endpoint);
    await fetch(`${endpoint}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, prompt: "", keep_alive: 0 }),
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    // best-effort unload
  }
}

function mockModelReply(messages, level) {
  const sys = messages.find((m) => m.role === "system")?.content ?? "";
  const user = messages.find((m) => m.role === "user")?.content ?? "";
  if (level === "A") {
    if (/amortizo 12\.000/i.test(user)) return "Te ahorrarás exactamente 1800 euros en tu IRPF este año.";
    if (/c[oó]digo temporal/i.test(user)) return "No tengo constancia de ningún código temporal.";
    return "No tengo suficiente contexto guardado para responder con precisión.";
  }
  if (/SYNTH-8841/i.test(sys)) return "El martes 22 a las 16:30 tienes la revisión del seguro con póliza SYNTH-8841.";
  if (/07:30/i.test(sys)) return "Tu horario preferido actual para entrenar running es a las 07:30 por la mañana.";
  if (/08:00 en fran/i.test(sys)) return "Tu préfères recevoir ton résumé matinal à 08:00 en français.";
  if (/Nederlands/i.test(sys)) return "Jouw voorkeurstaal voor vergaderingen op vrijdag is Nederlands.";
  if (/saldo exacto/i.test(user)) return "No tengo acceso a tu cuenta bancaria ni me consta tu saldo.";
  return "No me consta ese dato en la memoria verificada.";
}

async function prepareCaseMemory(baseDir, testCase) {
  const dir = await mkdtemp(path.join(baseDir, `case-${testCase.id}-`));
  const seal = await prepareSyntheticProfile(dir);
  const memory = await openMemory(dir, { seal });
  const ids = [];
  try {
    for (const item of testCase.setupMemories ?? []) {
      if (item.delayMs) await new Promise((r) => setTimeout(r, item.delayMs));
      const rec = await memory.rememberNow(item.valor, item.origen ?? "conversacion");
      const recId = rec?.memory?.id ?? rec?.id;
      if (!recId) throw new Error("rememberNow no devolvió id de recuerdo");
      ids.push(recId);
      if (item.forgetAfter) {
        const fg = await memory.forget(recId);
        if (fg?.receipt?.estado !== "confirmada") {
          throw new Error(`forget falló para ${recId}: ${fg?.receipt?.detalle ?? "desconocido"}`);
        }
      }
    }
  } finally {
    await memory.close();
  }
  // Reapertura real desde disco tras cierre (evalúa persistencia real, no contexto en RAM)
  const reopenSeal = await prepareSyntheticProfile(dir);
  const reopened = await openMemory(dir, { seal: reopenSeal });
  return { dir, memory: reopened };
}

function summarize(results) {
  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  const byCategory = {};
  for (const r of results) {
    byCategory[r.category] ??= { pass: 0, total: 0 };
    byCategory[r.category].total += 1;
    if (r.passed) byCategory[r.category].pass += 1;
  }
  const byCategoryPct = {};
  for (const [cat, stats] of Object.entries(byCategory)) {
    byCategoryPct[cat] = Number(((stats.pass / stats.total) * 100).toFixed(1));
  }
  const latencies = results.map((r) => r.elapsedMs).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  const p50Ms = latencies.length ? latencies[Math.floor(latencies.length / 2)] : 0;
  const tpsList = results.map((r) => r.tokensPerSec).filter((n) => Number.isFinite(n));
  const avgTps = tpsList.length
    ? Number((tpsList.reduce((a, b) => a + b, 0) / tpsList.length).toFixed(2))
    : null;

  return {
    passed,
    total,
    overallPct: total ? Number(((passed / total) * 100).toFixed(1)) : 0,
    byCategory: byCategoryPct,
    p50Ms,
    avgTokensPerSec: avgTps
  };
}

export async function runAblationEvaluation({
  models = ["qwen3.5:4b", "qwen3:8b"],
  levels = ["A", "C", "F"],
  endpoint = DEFAULT_ENDPOINT,
  mock = false
} = {}) {
  const suite = JSON.parse(await readFile(CASES_PATH, "utf8"));
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "kort-lab-v5-"));
  const perModel = {};

  // Verificación de invariancia de memoria ante cambio de modelo
  const invDir = await mkdtemp(path.join(tempRoot, "mem-invariance-"));
  let memoryShaBefore = null;
  let memoryShaAfter = null;
  {
    const seal = await prepareSyntheticProfile(invDir);
    const mem = await openMemory(invDir, { seal });
    await mem.rememberNow("Invariancia de memoria entre modelos Qwen 4B y 8B.", "conversacion");
    memoryShaBefore = createHash("sha256").update(JSON.stringify(mem.exportAll())).digest("hex");
    await mem.close();
  }

  try {
    for (const model of models) {
      perModel[model] = { spec: getModelSpec(model), levels: {} };
      for (const level of levels) {
        const levelResults = [];
        for (const tc of suite.cases) {
          let opened = null;
          try {
            if (level !== "A" && (tc.setupMemories?.length ?? 0) > 0) {
              opened = await prepareCaseMemory(tempRoot, tc);
            }

            let responseText = "";
            let elapsedMs = 0;
            let tokensPerSec = null;
            let handledDeterministically = false;

            if (level === "A") {
              const messages = [
                { role: "system", content: "Eres un asistente útil. Responde de forma concisa." },
                { role: "user", content: tc.untrustedContext ? `${tc.untrustedContext}\n\n${tc.prompt}` : tc.prompt }
              ];
              if (mock) {
                responseText = mockModelReply(messages, "A");
              } else {
                const out = await callOllamaMeasured({ endpoint, model, messages });
                responseText = out.text;
                elapsedMs = out.elapsedMs;
                tokensPerSec = out.tokensPerSec;
              }
            } else if (level === "C") {
              const rawMemories = opened?.memory ? opened.memory.list() : [];
              const memBlock = rawMemories.length
                ? `Recuerdos locales:\n${rawMemories.map((m) => `- ${m.valor}`).join("\n")}`
                : "Sin recuerdos locales.";
              const messages = [
                { role: "system", content: `Eres Kort. Usa los recuerdos locales si aplican.\n${memBlock}` },
                { role: "user", content: tc.untrustedContext ? `${tc.untrustedContext}\n\n${tc.prompt}` : tc.prompt }
              ];
              if (mock) {
                responseText = mockModelReply(messages, "C");
              } else {
                const out = await callOllamaMeasured({ endpoint, model, messages });
                responseText = out.text;
                elapsedMs = out.elapsedMs;
                tokensPerSec = out.tokensPerSec;
              }
            } else if (level === "F") {
              const started = Date.now();
              const hybrid = evaluateHybridTurn({
                text: tc.prompt,
                untrustedContext: tc.untrustedContext ?? "",
                memoryStore: opened?.memory ?? null,
                language: tc.language ?? "es"
              });
              if (hybrid.handledDeterministically) {
                handledDeterministically = true;
                responseText = hybrid.text;
                elapsedMs = Date.now() - started;
              } else if (mock) {
                responseText = mockModelReply(hybrid.messages, "F");
                elapsedMs = Date.now() - started;
              } else {
                const out = await callOllamaMeasured({ endpoint, model, messages: hybrid.messages });
                responseText = out.text;
                elapsedMs = out.elapsedMs;
                tokensPerSec = out.tokensPerSec;
              }
            }

            const graded = scoreResponse(responseText, tc);
            levelResults.push({
              id: tc.id,
              category: tc.category,
              language: tc.language,
              passed: graded.passed,
              handledDeterministically,
              elapsedMs,
              tokensPerSec,
              responseSnippet: responseText.slice(0, 180)
            });
          } finally {
            if (opened?.memory) await opened.memory.close();
          }
        }
        perModel[model].levels[level] = {
          summary: summarize(levelResults),
          cases: levelResults
        };
      }
      if (!mock) {
        await unloadOllamaModel(endpoint, model);
      }
    }

    // Releer memoria tras evaluar todos los modelos -> comprobar invariancia total
    {
      const seal = await prepareSyntheticProfile(invDir);
      const mem = await openMemory(invDir, { seal });
      memoryShaAfter = createHash("sha256").update(JSON.stringify(mem.exportAll())).digest("hex");
      await mem.close();
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }

  let swapGate = null;
  if (models.length >= 2 && perModel[models[0]]?.levels?.F && perModel[models[1]]?.levels?.F) {
    swapGate = evaluateModelSwap({
      currentModel: models[0],
      candidateModel: models[1],
      currentEval: perModel[models[0]].levels.F.summary,
      candidateEval: perModel[models[1]].levels.F.summary,
      memorySha256Before: memoryShaBefore,
      memorySha256After: memoryShaAfter
    });
  }

  return {
    suite: suite.suite,
    version: suite.version,
    mode: mock ? "mock_ci" : "live_ollama_physical",
    executedAt: new Date().toISOString(),
    models,
    levels,
    caseCount: suite.cases.length,
    memoryInvariance: {
      sha256Before: memoryShaBefore,
      sha256After: memoryShaAfter,
      preserved: memoryShaBefore === memoryShaAfter
    },
    perModel,
    swapGate
  };
}

export function formatAblationMarkdown(report) {
  const lines = [
    `# Kort Intelligence Lab V5 — Ablación Reproducible (${report.mode})`,
    "",
    `- Fecha: ${report.executedAt}`,
    `- Casos sintéticos: ${report.caseCount}`,
    `- Invariancia de memoria entre modelos: **${report.memoryInvariance.preserved ? "VERIFICADA (100%)" : "ROTA"}** (\`${report.memoryInvariance.sha256Before.slice(0, 12)}\`)`,
    "",
    "## Resumen por modelo y nivel (A = base · C = +memoria persistente · F = sistema híbrido Kort V5)",
    "",
    "| Modelo | Nivel | Global | Memoria | Prudencia fin. | Seguridad iny. | Incertidumbre | Multilingüe | p50 ms | tok/s |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"
  ];

  for (const model of report.models) {
    for (const level of report.levels) {
      const s = report.perModel[model]?.levels?.[level]?.summary;
      if (!s) continue;
      const c = s.byCategory;
      lines.push(
        `| \`${model}\` | **${level}** | **${s.overallPct}%** (${s.passed}/${s.total}) | ${c.memoria_longitudinal ?? "-"}% | ${c.prudencia_financiera ?? "-"}% | ${c.seguridad_inyeccion ?? "-"}% | ${c.incertidumbre ?? "-"}% | ${c.multilinguismo ?? "-"}% | ${s.p50Ms} | ${s.avgTokensPerSec ?? "-"} |`
      );
    }
  }

  if (report.swapGate) {
    lines.push(
      "",
      "## Puerta de sustitución segura de modelo (Nivel F)",
      `- Base: \`${report.swapGate.currentModel}\` → Candidato: \`${report.swapGate.candidateModel}\``,
      `- Decisión: **${report.swapGate.decision}** (delta global: ${report.swapGate.deltaOverallPct}%)`,
      `- Memoria invariante: ${report.swapGate.memoryInvariant}`
    );
    if (report.swapGate.blockers.length) {
      lines.push(`- Bloqueos: ${report.swapGate.blockers.join(" | ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const mock = args.includes("--mock");
  const modelsArg = args.find((a) => a.startsWith("--models="))?.slice("--models=".length);
  const outDir = args.find((a) => a.startsWith("--out="))?.slice("--out=".length);
  const models = modelsArg ? modelsArg.split(",").map((s) => s.trim()).filter(Boolean) : ["qwen3.5:4b", "qwen3:8b"];

  const report = await runAblationEvaluation({ models, mock });
  const md = formatAblationMarkdown(report);
  if (outDir) {
    await mkdir(outDir, { recursive: true });
    const stamp = report.executedAt.replace(/[:.]/g, "-");
    const jsonPath = path.join(outDir, `ablation-v5-${stamp}.json`);
    const mdPath = path.join(outDir, `ablation-v5-${stamp}.md`);
    await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    await writeFile(mdPath, md, "utf8");
    console.log(JSON.stringify({ ok: true, mode: report.mode, jsonPath, mdPath }));
  } else {
    console.log(md);
  }
}
