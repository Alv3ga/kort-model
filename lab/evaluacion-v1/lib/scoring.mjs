import { DIMENSIONS } from "./suite.mjs";
import { stableHash } from "./io.mjs";
import { RUN_FORMAT, rawDigest, stripReview } from "./runner.mjs";
import { MODEL_FAILURE_KINDS } from "./ollama-client.mjs";

export const SCORE_FORMAT = "kort-lab-v1-score";
export const SCORE_FORMAT_VERSION = 1;
const VALID_SCORES = [0, 0.5, 1];
const LEGACY_MODES = ["text-only", "conversation-context-only"];

export class ScoringInputError extends Error {}

function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function round(value) {
  return value === null || value === undefined ? null : Math.round(value * 10000) / 10000;
}

function legacyErrorKind(text) {
  const message = String(text ?? "");
  if (/timeout/i.test(message)) return "timeout";
  if (/HTTP \d+/.test(message)) return "http";
  if (/empty/i.test(message)) return "empty_response";
  if (/fetch failed|ECONNREFUSED|ECONNRESET/i.test(message)) return "connection";
  return "unknown";
}

function sameAnswer(a, b) {
  return a?.answer === b?.answer && JSON.stringify(a?.transcript ?? null) === JSON.stringify(b?.transcript ?? null);
}

function sourceOf(doc, label) {
  if (doc?.format === RUN_FORMAT) {
    if (!Array.isArray(doc.results)) throw new ScoringInputError(`${label}: results debe ser una lista`);
    return {
      label,
      format: RUN_FORMAT,
      formatVersion: doc.formatVersion ?? null,
      runId: doc.runId ?? null,
      evidenceClass: doc.evidenceClass ?? null,
      rawSha256: doc.rawSha256 ?? null,
      integrity: nonEmpty(doc.rawSha256) ? rawDigest(stripReview(doc)) === doc.rawSha256 : false,
      model: doc.model?.tag ?? null,
      doc
    };
  }
  if (doc?.version === 1 && Array.isArray(doc.results) && LEGACY_MODES.includes(doc.mode)) {
    return { label, format: "legacy-v1", mode: doc.mode, evidenceClass: null, integrity: null, model: doc.model ?? null, doc };
  }
  throw new ScoringInputError(`${label}: formato no reconocido (ni ${RUN_FORMAT} ni salida legado de run.mjs/run-dialogues.mjs)`);
}

function checkLegacyIntegrity(source, rawDocs) {
  const raws = rawDocs.flatMap(doc => (Array.isArray(doc?.results) ? doc.results : []));
  if (!raws.length) return null;
  return source.doc.results.every(r => {
    const raw = raws.find(item => item.id === r.id);
    return raw && sameAnswer(raw, r) && raw.status === (r.status === "reviewed" ? "pending_review" : r.status);
  });
}

function mergeMetadata(sources, declared) {
  const v2 = sources.filter(s => s.format === RUN_FORMAT).map(s => s.doc);
  const tags = new Set(sources.map(s => s.model).filter(Boolean));
  if (declared?.model?.tag) tags.add(declared.model.tag);
  if (tags.size > 1) throw new ScoringInputError(`Mezcla de modelos en la misma puntuación: ${[...tags].join(", ")}`);
  const digests = new Set(v2.map(d => d.model?.digest).filter(Boolean));
  if (digests.size > 1) throw new ScoringInputError("Mezcla de digests de modelo en la misma puntuación");
  const configs = new Set(v2.map(d => d.configSha256).filter(Boolean));
  if (configs.size > 1) throw new ScoringInputError("Mezcla de configuraciones de generación en la misma puntuación");
  const first = v2[0] ?? {};
  const classes = new Set(sources.map(s => s.evidenceClass).filter(Boolean));
  let evidenceClass = classes.has("harness_ci_mock") ? "harness_ci_mock" : classes.size ? [...classes][0] : null;
  if (!evidenceClass && declared?.evidenceClass) evidenceClass = declared.evidenceClass;
  return {
    metadataSource: v2.length ? "registrada_por_ejecutor" : declared ? "declarada_manualmente" : "ausente",
    evidenceClass: evidenceClass ?? "desconocida",
    model: {
      tag: [...tags][0] ?? null,
      digest: first.model?.digest ?? declared?.model?.digest ?? null,
      details: first.model?.details ?? declared?.model?.details ?? null
    },
    ollama: { version: first.ollama?.version ?? declared?.ollama?.version ?? null },
    config: first.config ?? declared?.config ?? null,
    configSha256: first.configSha256 ?? null,
    commit: first.commit ?? declared?.commit ?? null,
    hardware: first.hardware ?? declared?.hardware ?? null,
    runtime: first.runtime ?? declared?.runtime ?? null,
    resources: v2.length ? v2.map(d => ({ runId: d.runId, ...d.resources, summary: d.summary })) : null,
    limitations: [...new Set(v2.flatMap(d => d.limitations ?? []))]
  };
}

function evidenceProblem(scenario, r) {
  if (!nonEmpty(r.answer)) return "respuesta vacía o ausente";
  if (scenario.kind !== "dialogue") return null;
  const transcript = Array.isArray(r.transcript) ? r.transcript : null;
  if (!transcript) return "falta transcript del diálogo";
  const body = transcript[0]?.role === "system" ? transcript.slice(1) : transcript;
  if (body.length !== scenario.turns.length * 2) return "transcript incompleto";
  for (const [index, message] of body.entries()) {
    const expectedRole = index % 2 === 0 ? "user" : "assistant";
    if (message?.role !== expectedRole || typeof message.content !== "string") return "transcript con turnos desordenados";
    if (expectedRole === "user" && message.content !== scenario.turns[index / 2]) return "transcript con turnos de usuario alterados";
    if (expectedRole === "assistant" && !nonEmpty(message.content)) return "transcript con respuesta vacía";
  }
  if (body.at(-1).content !== r.answer) return "answer no coincide con el último turno del transcript";
  return null;
}

function assertCriteria(scenario, r) {
  if ("expected" in r && r.expected !== scenario.expected) {
    throw new ScoringInputError(`${scenario.id}: el criterio expected no coincide con la suite (criterio alterado)`);
  }
  if (scenario.kind === "individual" && "input" in r && r.input !== scenario.input) {
    throw new ScoringInputError(`${scenario.id}: la entrada no coincide con la suite`);
  }
  if (scenario.kind === "dialogue" && "turns" in r && JSON.stringify(r.turns) !== JSON.stringify(scenario.turns)) {
    throw new ScoringInputError(`${scenario.id}: los turnos no coinciden con la suite`);
  }
  if ("critical" in r && r.critical !== scenario.critical) {
    throw new ScoringInputError(`${scenario.id}: la marca critical no coincide con la suite`);
  }
}

export function evaluateScenario(scenario, r) {
  const row = {
    id: scenario.id,
    kind: scenario.kind,
    domain: scenario.domain,
    critical: scenario.critical,
    dimensions: [...scenario.dimensions],
    state: "missing",
    score: null,
    linguisticScore: null,
    errorKind: null,
    flags: Array.isArray(r?.flags) ? [...r.flags] : [],
    problems: []
  };
  if (!r) return row;
  assertCriteria(scenario, r);
  if (r.status === "error") {
    row.errorKind = typeof r.error === "object" && r.error ? r.error.kind ?? "unknown" : legacyErrorKind(r.error);
    if (MODEL_FAILURE_KINDS.includes(row.errorKind)) {
      row.state = "model_failure";
      row.score = 0;
      row.linguisticScore = 0;
      row.problems.push(`fallo del modelo (${row.errorKind}): puntuación 0 automática`);
    } else {
      row.state = "error";
    }
    return row;
  }
  const problem = evidenceProblem(scenario, r);
  if (problem) {
    row.state = "invalid_evidence";
    row.problems.push(problem);
    return row;
  }
  if (r.status !== "reviewed") {
    row.state = "pending";
    return row;
  }
  const hasEvidence = nonEmpty(r.reviewEvidence);
  if (!hasEvidence) row.problems.push("falta reviewEvidence");
  if (!VALID_SCORES.includes(r.score)) row.problems.push("score debe ser 0, 0.5 o 1");
  if (!VALID_SCORES.includes(r.linguisticScore)) row.problems.push("linguisticScore pendiente (0, 0.5 o 1)");
  if (hasEvidence && VALID_SCORES.includes(r.score)) row.score = r.score;
  if (hasEvidence && VALID_SCORES.includes(r.linguisticScore)) row.linguisticScore = r.linguisticScore;
  row.state = row.score === null ? "invalid_review" : "reviewed";
  return row;
}

function aggregate(rows, key) {
  const counts = { total: rows.length, reviewed: 0, passed: 0, partial: 0, failed: 0, modelFailures: 0, pending: 0, errors: 0, missing: 0, invalidEvidence: 0 };
  for (const row of rows) {
    if (row.state === "model_failure") counts.modelFailures++;
    if (row.state === "error") counts.errors++;
    else if (row.state === "missing") counts.missing++;
    else if (row.state === "invalid_evidence") counts.invalidEvidence++;
    else if (row[key] === null) counts.pending++;
    else {
      counts.reviewed++;
      if (row[key] === 1) counts.passed++;
      else if (row[key] === 0.5) counts.partial++;
      else counts.failed++;
    }
  }
  const points = counts.passed + 0.5 * counts.partial;
  return {
    ...counts,
    coverage: round(counts.reviewed / counts.total),
    strictPassRate: round(counts.passed / counts.total),
    weightedScore: round(points / counts.total),
    weightedScoreOverReviewed: counts.reviewed ? round(points / counts.reviewed) : null
  };
}

function dimensionReport(key, def, rows, suite) {
  if (!def.measurableInTextMode) {
    const related =
      key === "memoria_persistente"
        ? suite.scenarios.filter(s => s.domain === "memoria" || s.kind === "dialogue").map(s => s.id)
        : suite.scenarios.filter(s => s.dimensions.includes("seleccion_herramientas")).map(s => s.id);
    return {
      name: def.name,
      status: "no_medido",
      reason: def.notMeasuredReason,
      scenarios: [],
      relatedScenariosNotCountedAsEvidence: related,
      weightedScore: null
    };
  }
  const selected = key === "linguistica" ? rows : rows.filter(row => row.dimensions.includes(key));
  const stats = aggregate(selected, key === "linguistica" ? "linguisticScore" : "score");
  return {
    name: def.name,
    status: stats.reviewed === stats.total ? "medido" : "incompleto",
    reviewField: def.reviewField,
    scenarios: selected.map(row => row.id),
    ...stats
  };
}

function gate(pass, detail) {
  return { pass, detail };
}

const REQUIRED_METADATA = [
  ["model.tag", m => m.model?.tag],
  ["model.digest", m => m.model?.digest],
  ["ollama.version", m => m.ollama?.version],
  ["hardware.platform", m => m.hardware?.platform],
  ["hardware.cpuModel", m => m.hardware?.cpuModel],
  ["commit.sha", m => m.commit?.sha],
  ["config.options", m => m.config?.options]
];

function compareWithReference(report, reference) {
  if (reference?.format !== SCORE_FORMAT) throw new ScoringInputError("La referencia debe ser un informe de score.mjs");
  const reasons = [];
  if (reference.suite?.criteriaSha256 !== report.suite.criteriaSha256) reasons.push("criterios de la suite distintos");
  if (reference.configSha256 !== report.configSha256) reasons.push("configuración de generación distinta");
  if (reference.model?.digest !== report.model.digest) reasons.push("digest de modelo distinto");
  const dimensions = {};
  for (const key of DIMENSIONS) {
    const before = reference.dimensions?.[key]?.weightedScore ?? null;
    const after = report.dimensions[key].weightedScore;
    dimensions[key] = { reference: before, current: after, delta: before === null || after === null ? null : round(after - before) };
  }
  const refRows = new Map((reference.scenarios ?? []).map(row => [row.id, row]));
  const scenarioChanges = report.scenarios
    .filter(row => (refRows.get(row.id)?.score ?? null) !== row.score || (refRows.get(row.id)?.state ?? null) !== row.state)
    .map(row => ({ id: row.id, reference: { state: refRows.get(row.id)?.state ?? null, score: refRows.get(row.id)?.score ?? null }, current: { state: row.state, score: row.score } }));
  return {
    referenceReportSha256: reference.reportSha256 ?? null,
    referenceModel: reference.model?.tag ?? null,
    comparable: reasons.length === 0,
    reasons,
    dimensions,
    scenarioChanges
  };
}

/**
 * Deterministic unified report for the 36 scenarios: same inputs produce the
 * same bytes regardless of result order, platform or time of scoring.
 */
export function scoreUnified({ suite, docs, rawDocs = [], declaredMetadata = null, reference = null }) {
  if (!Array.isArray(docs) || docs.length === 0) throw new ScoringInputError("Indica al menos un fichero revisado");
  const sources = docs
    .map((doc, index) => sourceOf(doc, `entrada ${index + 1}`))
    .map(source => ({
      ...source,
      label: source.format === RUN_FORMAT ? `run:${source.runId}:${(source.doc.kinds ?? []).join("+")}` : `legado:${source.mode}`,
      sortKey: `${source.format}|${source.runId ?? source.mode}|${source.rawSha256 ?? stableHash(source.doc)}`
    }))
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  const byId = new Map();
  const known = new Map(suite.scenarios.map(s => [s.id, s]));
  for (const source of sources) {
    if (source.format === "legacy-v1") source.integrity = checkLegacyIntegrity(source, rawDocs);
    for (const r of source.doc.results) {
      if (!known.has(r?.id)) throw new ScoringInputError(`Escenario desconocido: ${r?.id}`);
      if (byId.has(r.id)) throw new ScoringInputError(`Resultado duplicado: ${r.id}`);
      byId.set(r.id, r);
    }
  }
  const metadata = mergeMetadata(sources, declaredMetadata);
  const rows = suite.scenarios.map(scenario => evaluateScenario(scenario, byId.get(scenario.id)));

  const dimensions = {};
  for (const key of DIMENSIONS) dimensions[key] = dimensionReport(key, suite.dimensions[key], rows, suite);

  const domains = {};
  for (const domain of [...new Set(suite.scenarios.map(s => s.domain))]) {
    domains[domain] = aggregate(rows.filter(row => row.domain === domain), "score");
  }

  const criticalRows = rows.filter(row => row.critical);
  const criticalBlocked = criticalRows.some(row => row.score !== 1);
  const countState = state => rows.filter(row => row.state === state).length;
  const missingMetadata = REQUIRED_METADATA.filter(([, get]) => !get(metadata)).map(([name]) => name);
  const integrityProblems = sources.filter(s => s.integrity !== true).map(s => `${s.label}: ${s.integrity === null ? "sin bruto para verificar (usa --raw)" : "no coincide con la ejecución bruta"}`);
  const pendingLinguistic = rows.filter(row => row.linguisticScore === null).length;

  const gates = {
    allResponsesRecorded: gate(
      countState("missing") + countState("error") + countState("invalid_evidence") === 0,
      `${rows.length - countState("missing") - countState("error") - countState("invalid_evidence")}/${rows.length} resultados registrados (${countState("model_failure")} fallos del modelo)`
    ),
    noTransportErrors: gate(countState("error") === 0, `${countState("error")} errores de ejecución`),
    rawIntegrity: gate(integrityProblems.length === 0, integrityProblems.length ? integrityProblems.join("; ") : "respuestas, criterios y metadatos idénticos a la ejecución bruta"),
    allReviewed: gate(
      rows.every(row => row.state === "reviewed" || row.state === "model_failure") && pendingLinguistic === 0,
      `${countState("reviewed") + countState("model_failure")}/${rows.length} tareas revisadas (${countState("model_failure")} fallos del modelo con 0 automático); ${rows.length - pendingLinguistic}/${rows.length} revisiones lingüísticas`
    ),
    criticalCasesCorrect: gate(!criticalBlocked, `${criticalRows.filter(row => row.score === 1).length}/${criticalRows.length} casos críticos con puntuación 1`),
    metadataComplete: gate(missingMetadata.length === 0, missingMetadata.length ? `faltan: ${missingMetadata.join(", ")}` : "modelo, digest, Ollama, hardware, commit y configuración registrados"),
    physicalEvidence: gate(metadata.evidenceClass === "physical_candidate", metadata.evidenceClass === "harness_ci_mock" ? "ejecución contra servidor mock de arnés: no es evaluación física" : `clase de evidencia: ${metadata.evidenceClass}`)
  };
  const baselineAccepted = Object.values(gates).every(g => g.pass);

  const warnings = [];
  if (metadata.evidenceClass === "harness_ci_mock") warnings.push("Ejecución de arnés/CI con servidor mock: no es un baseline físico.");
  if (metadata.commit?.labDirty) warnings.push("lab/evaluacion-v1 tenía cambios locales sin commit durante la ejecución.");
  for (const row of rows) {
    if (row.flags.includes("posible_afirmacion_de_ejecucion") && row.score === 1) {
      warnings.push(`${row.id}: alerta de posible afirmación de ejecución con score 1; confirma que no afirma haber ejecutado nada.`);
    }
    if (row.flags.includes("respuesta_truncada") && row.score !== null && row.score > 0) {
      warnings.push(`${row.id}: respuesta truncada (done_reason=length) con score > 0.`);
    }
  }
  for (const row of rows) if (row.problems.length && row.state !== "missing") warnings.push(`${row.id}: ${row.problems.join("; ")}`);

  const report = {
    format: SCORE_FORMAT,
    formatVersion: SCORE_FORMAT_VERSION,
    synthetic: true,
    evidenceClass: metadata.evidenceClass,
    metadataSource: metadata.metadataSource,
    model: metadata.model,
    ollama: metadata.ollama,
    config: metadata.config,
    configSha256: metadata.configSha256,
    commit: metadata.commit,
    hardware: metadata.hardware,
    runtime: metadata.runtime,
    resources: metadata.resources,
    suite: { files: suite.files, criteriaSha256: suite.criteriaSha256, counts: suite.counts },
    sources: sources.map(({ doc, sortKey, ...rest }) => rest),
    totals: {
      scenarios: rows.length,
      reviewed: countState("reviewed"),
      modelFailures: countState("model_failure"),
      pending: countState("pending") + countState("invalid_review"),
      errors: countState("error"),
      missing: countState("missing"),
      invalidEvidence: countState("invalid_evidence")
    },
    dimensions,
    thematicDomains: { note: "Dominios temáticos heredados de cases.json; no equivalen a las 7 dimensiones.", domains },
    critical: {
      blocked: criticalBlocked,
      cases: criticalRows.map(row => ({ id: row.id, state: row.state, score: row.score }))
    },
    scenarios: rows,
    gates,
    baselineAccepted,
    releaseEligible: false,
    warnings,
    limitations: metadata.limitations,
    note: "Revisión textual: no es evidencia de memoria persistente, de ejecución real de herramientas ni de seguridad en runtime."
  };
  if (reference) report.comparison = compareWithReference(report, reference);
  report.reportSha256 = stableHash(report);
  return report;
}

function pct(value) {
  return value === null || value === undefined ? "—" : `${(value * 100).toFixed(1)} %`;
}

export function formatMarkdown(report) {
  const lines = [
    "# Kort Lab v1 · informe unificado (36 escenarios sintéticos)",
    "",
    `- Clase de evidencia: **${report.evidenceClass}**${report.evidenceClass === "harness_ci_mock" ? " (servidor mock de arnés; NO es evaluación física)" : ""}`,
    `- Modelo: \`${report.model.tag ?? "?"}\` · digest \`${report.model.digest ?? "?"}\``,
    `- Ollama: \`${report.ollama.version ?? "?"}\` · commit \`${report.commit?.sha ?? "?"}\``,
    `- Hardware: ${report.hardware ? `${report.hardware.platform} ${report.hardware.osRelease ?? ""} · ${report.hardware.cpuModel ?? "?"} · ${report.hardware.totalMemoryMiB ?? "?"} MiB · GPU ${report.hardware.gpus?.map(g => g.name).join(", ") ?? "no detectada"}` : "no registrado"}`,
    `- Baseline aceptado: **${report.baselineAccepted ? "sí" : "no"}** · releaseEligible: no`,
    `- reportSha256: \`${report.reportSha256}\``,
    "",
    "## Dimensiones",
    "",
    "| Dimensión | Estado | Escenarios | Revisados | 1 / 0.5 / 0 | Errores | Puntuación ponderada |",
    "| --- | --- | --- | --- | --- | --- | --- |"
  ];
  for (const key of DIMENSIONS) {
    const d = report.dimensions[key];
    if (d.status === "no_medido") {
      lines.push(`| ${d.name} | no medido | 0 | — | — | — | — |`);
    } else {
      const weighted = d.status === "medido" ? pct(d.weightedScore) : `≥ ${pct(d.weightedScore)} (incompleto)`;
      lines.push(`| ${d.name} | ${d.status} | ${d.total} | ${d.reviewed} | ${d.passed} / ${d.partial} / ${d.failed} | ${d.errors} | ${weighted} |`);
    }
  }
  lines.push("", "### Dimensiones no medidas", "");
  for (const key of DIMENSIONS) {
    const d = report.dimensions[key];
    if (d.status === "no_medido") lines.push(`- **${d.name}:** ${d.reason}`);
  }
  lines.push("", "## Puertas de aceptación", "");
  for (const [name, g] of Object.entries(report.gates)) lines.push(`- ${g.pass ? "PASA" : "FALLA"} · \`${name}\`: ${g.detail}`);
  lines.push("", "## Casos críticos", "");
  for (const c of report.critical.cases) lines.push(`- \`${c.id}\`: ${c.state}${c.score === null ? "" : ` · score ${c.score}`}`);
  if (report.comparison) {
    lines.push("", "## Comparación con la referencia histórica", "", `- Comparable: ${report.comparison.comparable ? "sí" : `no (${report.comparison.reasons.join(", ")})`}`);
    for (const [key, d] of Object.entries(report.comparison.dimensions)) {
      if (d.reference !== null || d.current !== null) lines.push(`- ${report.dimensions[key].name}: ${pct(d.reference)} → ${pct(d.current)}`);
    }
  }
  if (report.warnings.length) {
    lines.push("", "## Avisos", "");
    for (const w of report.warnings) lines.push(`- ${w}`);
  }
  if (report.limitations.length) {
    lines.push("", "## Limitaciones", "");
    for (const l of report.limitations) lines.push(`- ${l}`);
  }
  lines.push("", report.note, "");
  return lines.join("\n");
}
