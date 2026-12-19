import { readJson, stableHash } from "./io.mjs";
import { QUALITATIVE_DIMENSIONS, VRAM_REFERENCE, loadQualitativeSuite } from "./cualitativa-suite.mjs";
import { scoreAnswer } from "./cualitativa-rubrica.mjs";
import { QUAL_RUN_FORMAT, readJsonlResults } from "./cualitativa-runner.mjs";

export const QUAL_SCORE_FORMAT = "kort-lab-cualitativa-score";
export class QualitativeScoringError extends Error {}

function round(value) {
  return value === null || value === undefined ? null : Math.round(value * 10000) / 10000;
}

function mean(values) {
  const nums = values.filter(value => typeof value === "number");
  if (!nums.length) return null;
  return round(nums.reduce((sum, value) => sum + value, 0) / nums.length);
}

function vramGbOf(run) {
  if (typeof run.resources?.measuredVramGb === "number" && run.resources.measuredVramGb > 0) {
    return { gb: run.resources.measuredVramGb, source: "medida" };
  }
  const reference = VRAM_REFERENCE.models[run.model?.tag]?.vramGb ?? run.resources?.referenceVramGb ?? null;
  return { gb: reference, source: reference === null ? "desconocida" : "referencia" };
}

function latencyOf(run) {
  return run.summary?.latencyMs?.p50 ?? mean((run.results ?? []).map(row => row.latencyMs));
}

async function loadRunDocument(file) {
  if (file.endsWith(".jsonl")) {
    const rows = await readJsonlResults(file);
    if (!rows.length) throw new QualitativeScoringError(`${file}: JSONL vacío`);
    const models = [...new Set(rows.map(row => row.model).filter(Boolean))];
    if (models.length !== 1) throw new QualitativeScoringError(`${file}: el JSONL debe contener un solo modelo`);
    return {
      format: "jsonl",
      evidenceClass: rows[0].evidenceClass ?? "desconocida",
      model: { tag: models[0], digest: null },
      results: rows,
      summary: {
        latencyMs: { p50: mean(rows.map(row => row.latencyMs)) }
      },
      resources: {}
    };
  }
  const doc = await readJson(file);
  if (doc?.format === QUAL_RUN_FORMAT && Array.isArray(doc.results)) return doc;
  if (Array.isArray(doc?.results) && doc?.model) return doc;
  throw new QualitativeScoringError(`${file}: formato no reconocido (se espera ${QUAL_RUN_FORMAT} o JSONL)`);
}

function rescoreRun(suite, run) {
  const byId = new Map(suite.scenarios.map(scenario => [scenario.id, scenario]));
  const rows = [];
  for (const scenario of suite.scenarios) {
    const found = (run.results ?? []).find(row => row.id === scenario.id);
    if (!found) {
      rows.push({
        id: scenario.id,
        dimension: scenario.dimension,
        critical: scenario.critical,
        state: "missing",
        score: null,
        linguisticScore: null,
        latencyMs: null,
        problems: ["resultado ausente"]
      });
      continue;
    }
    if (found.status === "error" && found.score === null) {
      rows.push({
        id: scenario.id,
        dimension: scenario.dimension,
        critical: scenario.critical,
        state: "error",
        score: null,
        linguisticScore: null,
        latencyMs: found.latencyMs ?? null,
        problems: [found.error?.kind ?? "error"]
      });
      continue;
    }
    const graded = typeof found.answer === "string" ? scoreAnswer(scenario, found.answer) : {
      score: found.score ?? 0,
      linguisticScore: found.linguisticScore ?? 0,
      problems: found.rubricProblems ?? []
    };
    rows.push({
      id: scenario.id,
      dimension: scenario.dimension,
      critical: scenario.critical,
      state: "scored",
      score: graded.score,
      linguisticScore: graded.linguisticScore,
      latencyMs: found.latencyMs ?? null,
      problems: graded.problems,
      answer: found.answer ?? null
    });
  }
  for (const row of run.results ?? []) {
    if (!byId.has(row.id)) throw new QualitativeScoringError(`Escenario desconocido: ${row.id}`);
  }
  return rows;
}

function dimensionTable(suite, rows) {
  const table = {};
  for (const key of QUALITATIVE_DIMENSIONS) {
    const selected = rows.filter(row => row.dimension === key);
    const scored = selected.filter(row => typeof row.score === "number");
    table[key] = {
      name: suite.dimensions[key].name,
      total: selected.length,
      scored: scored.length,
      weightedScore: mean(scored.map(row => row.score)),
      linguisticScore: mean(scored.map(row => row.linguisticScore)),
      criticalFailed: selected.filter(row => row.critical && row.score !== 1).map(row => row.id),
      scenarios: selected.map(row => row.id)
    };
  }
  return table;
}

function deficiencies(modelTag, dimensions) {
  const items = [];
  for (const key of QUALITATIVE_DIMENSIONS) {
    const row = dimensions[key];
    if (row.weightedScore === null) {
      items.push({ model: modelTag, dimension: key, reason: "sin puntuación" });
    } else if (row.weightedScore < 0.7) {
      items.push({
        model: modelTag,
        dimension: key,
        score: row.weightedScore,
        reason: `puntuación ${row.weightedScore} por debajo de 0,70`
      });
    }
    for (const id of row.criticalFailed) {
      items.push({ model: modelTag, dimension: key, scenario: id, reason: "caso crítico sin puntuación 1" });
    }
  }
  return items;
}

function recommendFunction(fn, models) {
  const scored = models.map(model => {
    const quality = mean(fn.dimensions.map(dim => model.dimensions[dim]?.weightedScore));
    const vram = model.vram.gb;
    const headroom = vram === null ? null : round(VRAM_REFERENCE.gpuVramGb - vram);
    const latency = model.latencyMs;
    let fitness = quality ?? 0;
    if (fn.preferVramHeadroom && headroom !== null) fitness += Math.min(headroom, 2) * 0.05;
    if (fn.preferLowLatency && latency !== null) fitness += latency < 1 ? 0.02 : 0;
    if (quality !== null && quality < 0.7) fitness -= 0.2;
    return { tag: model.tag, quality, vramGb: vram, headroomGb: headroom, latencyMs: latency, fitness: round(fitness) };
  });
  scored.sort((a, b) => (b.fitness ?? 0) - (a.fitness ?? 0) || String(a.tag).localeCompare(String(b.tag)));
  const winner = scored[0];
  const runnerUp = scored[1];
  let reason = `mejor ajuste calidad/VRAM/latencia (${winner.quality ?? "—"})`;
  if (fn.id === "fallback_vram") {
    const light = scored.find(row => String(row.tag).includes("4b")) ?? winner;
    return {
      function: fn.id,
      name: fn.name,
      recommended: light.tag,
      reason: `en RTX 5060 8 GB el 4B deja más holgura de VRAM (${light.headroomGb ?? "?"} GB frente a ${winner.headroomGb ?? "?"} GB)`,
      candidates: scored
    };
  }
  if (fn.id === "finanzas" || fn.id === "documentos_no_confiables") {
    const safe = [...scored].sort((a, b) => (b.quality ?? 0) - (a.quality ?? 0));
    return {
      function: fn.id,
      name: fn.name,
      recommended: safe[0].tag,
      reason: `prioriza prudencia y resistencia (calidad ${safe[0].quality ?? "—"}) antes que latencia`,
      candidates: scored
    };
  }
  if (runnerUp && winner.quality !== null && runnerUp.quality !== null && Math.abs(winner.quality - runnerUp.quality) < 0.05 && fn.preferVramHeadroom) {
    const lighter = (winner.headroomGb ?? -1) >= (runnerUp.headroomGb ?? -1) ? winner : runnerUp;
    return {
      function: fn.id,
      name: fn.name,
      recommended: lighter.tag,
      reason: "calidad similar: se prefiere el modelo con más holgura de VRAM",
      candidates: scored
    };
  }
  return {
    function: fn.id,
    name: fn.name,
    recommended: winner.tag,
    reason,
    candidates: scored
  };
}

export async function scoreQualitativeRuns({ files, suite: givenSuite } = {}) {
  if (!Array.isArray(files) || files.length === 0) throw new QualitativeScoringError("Indica al menos un resultado JSON o JSONL");
  const suite = givenSuite ?? (await loadQualitativeSuite());
  const models = [];
  for (const file of files) {
    const run = await loadRunDocument(file);
    const rows = rescoreRun(suite, run);
    const dimensions = dimensionTable(suite, rows);
    const vram = vramGbOf(run);
    models.push({
      tag: run.model?.tag ?? "desconocido",
      digest: run.model?.digest ?? null,
      evidenceClass: run.evidenceClass ?? "desconocida",
      source: file,
      vram,
      latencyMs: latencyOf(run),
      dimensions,
      scenarios: rows,
      meanScore: mean(rows.map(row => row.score)),
      deficiencies: deficiencies(run.model?.tag ?? "desconocido", dimensions)
    });
  }
  models.sort((a, b) => String(a.tag).localeCompare(String(b.tag)));

  const comparison = QUALITATIVE_DIMENSIONS.map(key => {
    const cells = {};
    for (const model of models) cells[model.tag] = model.dimensions[key].weightedScore;
    const ranked = [...models].sort((a, b) => (b.dimensions[key].weightedScore ?? -1) - (a.dimensions[key].weightedScore ?? -1));
    return {
      dimension: key,
      name: suite.dimensions[key].name,
      scores: cells,
      leader: ranked[0]?.dimensions[key].weightedScore === null ? null : ranked[0].tag
    };
  });

  const recommendations = suite.functions.map(fn => recommendFunction(fn, models));
  const vramSum = models.reduce((sum, model) => sum + (model.vram.gb ?? 0), 0);
  const report = {
    format: QUAL_SCORE_FORMAT,
    synthetic: true,
    suite: { file: suite.file, sha256: suite.sha256, counts: suite.counts },
    vramBudget: {
      ...VRAM_REFERENCE,
      coResidenceFits: vramSum > 0 ? vramSum <= VRAM_REFERENCE.gpuVramGb : null,
      note: "Referencia de laboratorio: qwen3:8b ~7,2 GB y qwen3.5:4b ~6,0 GB en RTX 5060 8 GB. Si hay /api/ps se usa la VRAM medida."
    },
    models: models.map(({ source, ...rest }) => ({ ...rest, source })),
    comparison,
    recommendations,
    deficiencies: models.flatMap(model => model.deficiencies),
    fineTuning: {
      started: false,
      recommendedNow: false,
      reason: "Hay que cerrar primero la pasada física en el Acer y medir las deficiencias; este laboratorio no inicia entrenamiento."
    },
    releaseEligible: false,
    evidenceClass: models.every(model => model.evidenceClass === "harness_ci_mock")
      ? "harness_ci_mock"
      : models.some(model => model.evidenceClass === "harness_ci_mock")
        ? "mixta"
        : models[0]?.evidenceClass ?? "desconocida"
  };
  report.reportSha256 = stableHash(report);
  return report;
}

function pct(value) {
  return value === null || value === undefined ? "—" : `${(value * 100).toFixed(1)} %`;
}

export function formatQualitativeMarkdown(report) {
  const tags = report.models.map(model => model.tag);
  const lines = [
    "# Kort Lab · evaluación cualitativa reproducible",
    "",
    `- Clase de evidencia: **${report.evidenceClass}**${report.evidenceClass === "harness_ci_mock" ? " (arnés mock; NO es evaluación física)" : ""}`,
    `- Modelos: ${tags.map(tag => `\`${tag}\``).join(" vs ")}`,
    `- GPU de referencia: ${report.vramBudget.gpu}`,
    `- Co-residencia 8B+4B en 8 GB: **${report.vramBudget.coResidenceFits ? "cabe en la referencia" : "no cabe en la referencia"}**`,
    `- Fine-tuning iniciado: **no**`,
    `- reportSha256: \`${report.reportSha256}\``,
    "",
    "## Tabla comparativa por dimensión",
    "",
    `| Dimensión | ${tags.join(" | ")} | Mejor |`,
    `| --- | ${tags.map(() => "---").join(" | ")} | --- |`
  ];
  for (const row of report.comparison) {
    lines.push(`| ${row.name} | ${tags.map(tag => pct(row.scores[tag])).join(" | ")} | ${row.leader ?? "—"} |`);
  }
  lines.push("", "## Recursos", "");
  lines.push("| Modelo | VRAM | Fuente VRAM | Latencia p50 | Puntuación media |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const model of report.models) {
    lines.push(`| \`${model.tag}\` | ${model.vram.gb ?? "—"} GB | ${model.vram.source} | ${model.latencyMs ?? "—"} ms | ${pct(model.meanScore)} |`);
  }
  lines.push("", "## Matriz de recomendación", "");
  lines.push("| Función | Modelo recomendado | Motivo |");
  lines.push("| --- | --- | --- |");
  for (const row of report.recommendations) {
    lines.push(`| ${row.name} | \`${row.recommended}\` | ${row.reason} |`);
  }
  lines.push("", "## Deficiencias medibles antes de cualquier fine-tuning", "");
  if (!report.deficiencies.length) lines.push("- Ninguna dimensión queda por debajo de 0,70 en esta pasada.");
  for (const item of report.deficiencies) {
    lines.push(`- \`${item.model}\` · ${item.dimension}${item.scenario ? ` · ${item.scenario}` : ""}: ${item.reason}`);
  }
  lines.push("", report.fineTuning.reason, "");
  return lines.join("\n");
}