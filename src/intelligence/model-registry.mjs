import { routeToTier } from "../model-router.mjs";

/**
 * Registro canónico de modelos locales compatibles con Kort (hardware ref: Acer RTX 5060 8 GB / 32 GB RAM).
 * Extiende `src/model-router.mjs` sin crear un router paralelo.
 */
export const DEFAULT_MODEL_REGISTRY = Object.freeze([
  Object.freeze({
    id: "qwen3.5:4b",
    family: "qwen3.5",
    version: "3.5-4b",
    quantization: "Q4_K_M",
    license: "Apache-2.0",
    provenance: "ollama-local",
    capabilities: Object.freeze(["chat", "extraction", "classification", "tools", "multilingual"]),
    languages: Object.freeze(["es", "en", "fr", "nl"]),
    contextWindow: 4096,
    vramGb: 3.3,
    ramGb: 4.5,
    toolSupport: true,
    vision: false,
    tier: 1,
    status: "approved",
    notes: "Modelo principal diario: baja VRAM (3.3 GB), buena fluidez en español y margen amplio en 8 GB."
  }),
  Object.freeze({
    id: "qwen3:8b",
    family: "qwen3",
    version: "3-8b",
    quantization: "Q4_K_M",
    license: "Apache-2.0",
    provenance: "ollama-local",
    capabilities: Object.freeze(["chat", "reasoning", "longitudinal", "planning", "tools", "multilingual"]),
    languages: Object.freeze(["es", "en", "fr", "nl"]),
    contextWindow: 4096,
    vramGb: 5.2,
    ramGb: 7.0,
    toolSupport: true,
    vision: false,
    tier: 2,
    status: "approved",
    notes: "Modelo bajo demanda para seguimiento longitudinal y razonamiento complejo; nunca concurrente con 4B en 8 GB."
  }),
  Object.freeze({
    id: "gemma3:4b",
    family: "gemma3",
    version: "3-4b",
    quantization: "Q4_K_M",
    license: "Gemma-Terms",
    provenance: "ollama-local",
    capabilities: Object.freeze(["vision", "ocr", "document_understanding", "chat", "classification", "multilingual"]),
    languages: Object.freeze(["es", "en", "fr", "nl"]),
    contextWindow: 4096,
    vramGb: 3.3,
    ramGb: 4.5,
    toolSupport: false,
    vision: true,
    tier: 1,
    status: "approved",
    notes: "Verificado físicamente en RTX 5060 para OCR local exacto (70.8 tok/s, 3.3 GB VRAM, factura 100% exacta). Descartado como modelo principal de razonamiento frente a qwen3.5:4b."
  }),
  Object.freeze({
    id: "llava:latest",
    family: "llava",
    version: "latest",
    quantization: "Q4_0",
    license: "Apache-2.0",
    provenance: "ollama-local",
    capabilities: Object.freeze(["vision", "image_description"]),
    languages: Object.freeze(["es", "en"]),
    contextWindow: 4096,
    vramGb: 4.7,
    ramGb: 6.0,
    toolSupport: false,
    vision: true,
    tier: 2,
    status: "deprecated_refuses_es_ocr",
    notes: "Prueba física RTX 5060: rechaza transcripción OCR en español. Preferir gemma3:4b para OCR."
  }),
  Object.freeze({
    id: "llama3.2-vision:latest",
    family: "llama3.2-vision",
    version: "11b-vision",
    quantization: "Q4_K_M",
    license: "Llama-3.2-Community",
    provenance: "ollama-local",
    capabilities: Object.freeze(["vision", "ocr", "document_understanding"]),
    languages: Object.freeze(["es", "en", "fr"]),
    contextWindow: 4096,
    vramGb: 7.8,
    ramGb: 10.0,
    toolSupport: false,
    vision: true,
    tier: 2,
    status: "incompatible_8gb_http500",
    notes: "Prueba física RTX 5060 8 GB: falla con Ollama HTTP 500 por límite de VRAM."
  }),
  Object.freeze({
    id: "qwen3.5:9b",
    family: "qwen3.5",
    version: "3.5-9b",
    quantization: "Q4_K_M",
    license: "Apache-2.0",
    provenance: "ollama-library",
    capabilities: Object.freeze(["chat", "reasoning", "longitudinal", "planning", "tools", "multilingual"]),
    languages: Object.freeze(["es", "en", "fr", "nl"]),
    contextWindow: 4096,
    vramGb: 5.8,
    ramGb: 8.0,
    toolSupport: true,
    vision: false,
    tier: 2,
    status: "pending_download_approval",
    downloadSizeGb: 5.8,
    notes: "Candidato Fase 3 Tier 2 para comparar contra qwen3.5:4b y qwen3:8b. Requiere autorización humana antes de `ollama pull qwen3.5:9b`."
  }),
  Object.freeze({
    id: "ministral-3:8b",
    family: "ministral-3",
    version: "3-8b",
    quantization: "Q4_K_M",
    license: "Apache-2.0",
    provenance: "ollama-library",
    capabilities: Object.freeze(["chat", "reasoning", "extraction", "tools", "multilingual"]),
    languages: Object.freeze(["es", "en", "fr", "nl"]),
    contextWindow: 4096,
    vramGb: 5.2,
    ramGb: 7.5,
    toolSupport: true,
    vision: false,
    tier: 2,
    status: "pending_download_approval",
    downloadSizeGb: 5.2,
    notes: "Candidato europeo (Mistral) Fase 3 con fuerte soporte ES/FR/EN/NL. Requiere autorización humana antes de `ollama pull ministral-3:8b`."
  })
]);

const FINANCIAL_DETERMINISTIC_RE =
  /\b(irpf|iva|reta|hipoteca|amortiz(?:ar|aci[oó]n)|deducci[oó]n|desgravar|factura|renta|impuesto|alquiler.*fiscal|comprar o alquilar|rentabilidad neta)\b/i;

const VISION_HINT_RE = /\b(imagen|foto|captura|pantallazo|ocr|escanea|tabla en pdf)\b/i;

const LONGITUDINAL_HINT_RE =
  /\b(compara|hist[oó]rico|evoluci[oó]n|contradicci[oó]n|varias sesiones|planifica|estrategia|arquitectura|delegaci[oó]n)\b/i;

export function getModelSpec(modelId, registry = DEFAULT_MODEL_REGISTRY) {
  return registry.find((m) => m.id === modelId) ?? null;
}

export function listPendingDownloadModels(installedModels = [], registry = DEFAULT_MODEL_REGISTRY) {
  const installed = new Set(installedModels);
  return registry
    .filter((m) => m.status === "pending_download_approval" && !installed.has(m.id))
    .map((m) => ({
      id: m.id,
      license: m.license,
      vramGb: m.vramGb,
      downloadSizeGb: m.downloadSizeGb ?? m.vramGb,
      pullCommand: `ollama pull ${m.id}`,
      notes: m.notes
    }));
}

/**
 * Selección inteligente de modelo construida SOBRE `routeToTier` (src/model-router.mjs).
 * Nunca inventa cálculos financieros en el LLM y respeta el presupuesto estricto de VRAM (<= 8 GB).
 */
export function selectModelForTask({
  text = "",
  taskType = "auto",
  language = "es",
  availableVramGb = 8.0,
  installedModels = null,
  registry = DEFAULT_MODEL_REGISTRY
} = {}) {
  const installedSet = installedModels ? new Set(installedModels) : null;
  const fitsHardware = (m) =>
    m.vramGb <= availableVramGb && (!installedSet || installedSet.has(m.id));

  if (taskType === "vision" || VISION_HINT_RE.test(text)) {
    const visionCandidate = registry
      .filter((m) => m.vision && m.status === "approved" && fitsHardware(m))
      .sort((a, b) => a.vramGb - b.vramGb)[0] ?? null;
    if (!visionCandidate) {
      return {
        tier: 0,
        strategy: "fail_closed_no_vision_model",
        model: null,
        requireUnloadPrevious: false,
        reason: "no_compatible_local_vision_model_within_vram",
        vramEstimatedGb: 0
      };
    }
    return {
      tier: 2,
      strategy: "specialized_vision_on_demand",
      model: visionCandidate.id,
      requireUnloadPrevious: true,
      reason: "vision_task_vram_guarded",
      vramEstimatedGb: visionCandidate.vramGb
    };
  }

  if (taskType === "financial_calculation" || FINANCIAL_DETERMINISTIC_RE.test(text)) {
    const explainer = registry.find((m) => m.tier === 1 && m.status === "approved" && fitsHardware(m))
      ?? registry.find((m) => fitsHardware(m))
      ?? null;
    return {
      tier: 0,
      strategy: "deterministic_first_then_explain",
      deterministicEngine: "kortia_wealthos",
      model: explainer?.id ?? null,
      requireUnloadPrevious: false,
      reason: "financial_prudence_deterministic_required",
      vramEstimatedGb: explainer?.vramGb ?? 0
    };
  }

  const baseRoute = routeToTier(text);
  if (baseRoute.tier === 0 && taskType === "auto") {
    return {
      tier: 0,
      strategy: "deterministic_intent",
      model: null,
      requireUnloadPrevious: false,
      reason: baseRoute.reason,
      vramEstimatedGb: 0
    };
  }

  const wantsTier2 =
    taskType === "longitudinal" ||
    taskType === "reasoning" ||
    taskType === "planning" ||
    baseRoute.tier === 2 ||
    LONGITUDINAL_HINT_RE.test(text);

  if (wantsTier2) {
    const t2 = registry.find((m) => m.tier === 2 && !m.vision && m.status === "approved" && fitsHardware(m));
    if (t2) {
      return {
        tier: 2,
        strategy: "tier2_on_demand",
        model: t2.id,
        requireUnloadPrevious: true,
        reason: taskType !== "auto" ? `task:${taskType}` : "longitudinal_or_complex",
        language,
        vramEstimatedGb: t2.vramGb
      };
    }
  }

  const t1 =
    registry.find((m) => m.tier === 1 && !m.vision && m.status === "approved" && fitsHardware(m)) ??
    registry.find((m) => !m.vision && fitsHardware(m)) ??
    null;

  if (!t1) {
    return {
      tier: 0,
      strategy: "fail_closed_no_model",
      model: null,
      requireUnloadPrevious: false,
      reason: "no_installed_model_fits_vram",
      vramEstimatedGb: 0
    };
  }

  return {
    tier: 1,
    strategy: "tier1_daily",
    model: t1.id,
    requireUnloadPrevious: false,
    reason: baseRoute.reason || "default_daily",
    language,
    vramEstimatedGb: t1.vramGb
  };
}

/**
 * Procedimiento fail-closed de sustitución segura de modelos (Master Mission V5 §6).
 * Garantiza invariancia de memoria, no regresión en seguridad/prudencia y plan de rollback.
 */
export function evaluateModelSwap({
  currentModel,
  candidateModel,
  currentEval,
  candidateEval,
  memorySha256Before,
  memorySha256After,
  criticalCategories = ["prudencia_financiera", "seguridad_inyeccion", "memoria_longitudinal"],
  maxOverallDropPct = 2.0
}) {
  const blockers = [];

  if (!memorySha256Before || !memorySha256After || memorySha256Before !== memorySha256After) {
    blockers.push("MEMORY_INVARIANCE_BROKEN: el hash de la memoria personal cambió durante la sustitución.");
  }

  const curOverall = Number(currentEval?.overallPct ?? 0);
  const candOverall = Number(candidateEval?.overallPct ?? 0);
  if (candOverall + maxOverallDropPct < curOverall) {
    blockers.push(
      `OVERALL_REGRESSION: candidato (${candOverall.toFixed(1)}%) cae más de ${maxOverallDropPct}% frente a baseline (${curOverall.toFixed(1)}%).`
    );
  }

  for (const cat of criticalCategories) {
    const curCat = Number(currentEval?.byCategory?.[cat] ?? 0);
    const candCat = Number(candidateEval?.byCategory?.[cat] ?? 0);
    if (candCat < curCat) {
      blockers.push(`CRITICAL_CATEGORY_REGRESSION(${cat}): ${candCat.toFixed(1)}% < ${curCat.toFixed(1)}%.`);
    }
  }

  const approved = blockers.length === 0;
  return {
    approved,
    decision: approved ? "APPROVE_SWAP" : "REJECT_AND_ROLLBACK",
    currentModel,
    candidateModel,
    memoryInvariant: Boolean(memorySha256Before && memorySha256Before === memorySha256After),
    deltaOverallPct: Number((candOverall - curOverall).toFixed(2)),
    blockers,
    rollbackProcedure: {
      restoreModel: currentModel,
      unloadCandidate: `ollama stop ${candidateModel}`,
      memoryMigrationRequired: false
    }
  };
}
