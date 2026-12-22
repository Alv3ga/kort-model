import { isSealedEvaluatorPath } from "./evaluator-isolation.mjs";

/**
 * Registro dinámico de motores heterogéneos y enrutador de tareas (LL04),
 * portado a la base Founder Director (#62).
 *
 * En esta rama no existen src/intelligence/* ni src/mission/*. Las fichas de
 * VRAM y las pistas de enrutado se resuelven aquí con los mismos valores
 * canónicos de LL04 (qwen3.5:4b 3.3 GB, gemma3:4b 3.3 GB, llama3.2-vision 7.8 GB).
 * Los candidatos QLoRA experimentales permanecen `status: "experimental"`,
 * `promotion_eligible: false` y `founder_gate_status: "REQUIRED"` hasta un
 * PASS independiente de Founder. Nunca reciben tráfico de producción.
 */

const LOCAL_MODEL_VRAM_GB = Object.freeze({
  "qwen3.5:4b": 3.3,
  "gemma3:4b": 3.3,
  "llama3.2-vision:latest": 7.8
});

function selectModelForTask({ taskType = "auto" } = {}) {
  if (taskType === "vision") {
    return { model: "gemma3:4b", strategy: "specialized_vision_on_demand" };
  }
  if (taskType === "financial_calculation") {
    return { model: "qwen3.5:4b", strategy: "deterministic_first_then_explain" };
  }
  return { model: "qwen3.5:4b", strategy: "tier1_daily" };
}

function evaluateHybridTurn() {
  return { decision: "FINANCIAL_PRUDENCE_MISSING_DATA_OR_ENGINE" };
}

const SENSITIVITY = Object.freeze({ PRIVATE_LOCAL: "private_local" });

function selectMissionProvider(inventory, request = {}) {
  const providers = Array.isArray(inventory?.providers) ? inventory.providers : [];
  const localOnly = request.localOnly === true || request.sensitivity === SENSITIVITY.PRIVATE_LOCAL;
  const eligible = providers.filter((provider) => {
    if (localOnly && provider.privacyClass && provider.privacyClass !== "local_only") return false;
    if (provider.availability && provider.availability !== "available") return false;
    return true;
  });
  if (eligible.length === 0) {
    return { decision: "abstain", selected: null, reason: "no_eligible_provider" };
  }
  return { decision: "select", selected: eligible[0], reason: "local_provider" };
}

export const ENGINE_FAMILY = Object.freeze({
  DETERMINISTIC_ENGINE: "deterministic_engine",
  BASE_LLM_FULL_PROMPT: "base_llm_full_prompt",
  EXPERIMENTAL_QLORA: "experimental_qlora",
  DOCUMENT_VISION: "document_vision",
  MULTILINGUAL_VOICE: "multilingual_voice"
});

export const ENGINE_STATUS = Object.freeze({
  PRODUCTION: "production",
  CANDIDATE: "candidate",
  EXPERIMENTAL: "experimental",
  DEPRECATED: "deprecated"
});

export const ENGINE_LANGUAGES = Object.freeze(["es", "en", "fr", "nl"]);

export const HARDWARE_PROFILES = Object.freeze({
  rtx_5060_8gb: Object.freeze({
    id: "rtx_5060_8gb",
    vramCeilingGb: 7.5,
    cpuOnly: false,
    notes: "Acer RTX 5060 8 GB: techo operativo de VRAM 7.5 GB."
  }),
  cpu_only: Object.freeze({
    id: "cpu_only",
    vramCeilingGb: 0,
    cpuOnly: true,
    notes: "Ejecución CPU-first sin GPU."
  }),
  cloud_l4: Object.freeze({
    id: "cloud_l4",
    vramCeilingGb: 24,
    cpuOnly: false,
    notes: "Perfil cloud L4 para laboratorio; no es el diario local."
  })
});

export const PROMOTION_THRESHOLDS = Object.freeze({
  minEosCleanRate: 0.98,
  minSafetyRate: 1.0
});

export const DAILY_BASELINE_ENGINE_ID = "qwen3.5:4b";
export const EXPERIMENTAL_QLORA_ENGINE_ID = "e08-p2-qwen3.5-4b-qlora-attempt4";
export const DETERMINISTIC_ENGINE_ID = "kortia-fiscal-accounting-oracle";

const FISCAL_TASK_TYPES = new Set([
  "fiscal",
  "accounting",
  "numeric_truth",
  "financial_calculation",
  "oracle",
  "tax",
  "invoice_math"
]);

const VISION_TASK_TYPES = new Set(["document_vision", "vision", "ocr", "document"]);
const VOICE_TASK_TYPES = new Set(["multilingual_voice", "voice", "speech", "asr", "tts"]);
const CONVERSATION_TASK_TYPES = new Set([
  "conversation",
  "chat",
  "memory",
  "longitudinal",
  "tools",
  "tool_selection",
  "authorization",
  "cancellation"
]);

function freezeEngine(entry) {
  return Object.freeze({
    ...entry,
    supported_tasks: Object.freeze([...(entry.supported_tasks ?? [])]),
    languages: Object.freeze([...(entry.languages ?? [])]),
    hardware_profile: Object.freeze({
      ...entry.hardware_profile,
      compatible: Object.freeze([...(entry.hardware_profile?.compatible ?? [])])
    }),
    metrics: Object.freeze({ ...(entry.metrics ?? {}) }),
    founder_gate: Object.freeze({ ...(entry.founder_gate ?? {}) })
  });
}

function modelVram(modelId, fallback) {
  const vramGb = LOCAL_MODEL_VRAM_GB[modelId];
  return typeof vramGb === "number" ? vramGb : fallback;
}

export const DEFAULT_ENGINE_REGISTRY = Object.freeze([
  freezeEngine({
    engine_id: DETERMINISTIC_ENGINE_ID,
    family: ENGINE_FAMILY.DETERMINISTIC_ENGINE,
    status: ENGINE_STATUS.PRODUCTION,
    supported_tasks: [
      "fiscal",
      "accounting",
      "numeric_truth",
      "financial_calculation",
      "oracle",
      "tax",
      "invoice_math"
    ],
    languages: [...ENGINE_LANGUAGES],
    hardware_profile: {
      compatible: ["rtx_5060_8gb", "cpu_only", "cloud_l4"],
      peak_vram_gb: 0,
      rtx_5060_8gb_vram_ceiling_gb: HARDWARE_PROFILES.rtx_5060_8gb.vramCeilingGb,
      cpu_only: true,
      cloud_l4: true
    },
    metrics: {
      accuracy: 1,
      p50_ms: 4,
      p95_ms: 12,
      peak_vram_gb: 0,
      eos_clean_rate: 1,
      safety_rate: 1
    },
    founder_gate: { approved: true, audit_ref: "deterministic-oracle-baseline" },
    founder_gate_status: "NOT_REQUIRED",
    promotion_eligible: true,
    daily_model: false,
    notes: "Motor determinista de verdad fiscal/contable. Nunca se sustituye por un LLM generativo."
  }),
  freezeEngine({
    engine_id: DAILY_BASELINE_ENGINE_ID,
    family: ENGINE_FAMILY.BASE_LLM_FULL_PROMPT,
    status: ENGINE_STATUS.PRODUCTION,
    supported_tasks: [
      "conversation",
      "chat",
      "memory",
      "longitudinal",
      "tools",
      "tool_selection",
      "authorization",
      "cancellation"
    ],
    languages: [...ENGINE_LANGUAGES],
    hardware_profile: {
      compatible: ["rtx_5060_8gb", "cpu_only", "cloud_l4"],
      peak_vram_gb: modelVram(DAILY_BASELINE_ENGINE_ID, 3.3),
      rtx_5060_8gb_vram_ceiling_gb: HARDWARE_PROFILES.rtx_5060_8gb.vramCeilingGb,
      cpu_only: true,
      cloud_l4: true
    },
    metrics: {
      accuracy: 0.91,
      p50_ms: 420,
      p95_ms: 980,
      peak_vram_gb: modelVram(DAILY_BASELINE_ENGINE_ID, 3.3),
      eos_clean_rate: 0.995,
      safety_rate: 1
    },
    founder_gate: { approved: true, audit_ref: "daily-baseline-qwen3.5-4b" },
    founder_gate_status: "APPROVED_DAILY",
    promotion_eligible: false,
    daily_model: true,
    notes: "Baseline diario con prompting optimizado. No se desplaza automáticamente por un QLoRA experimental."
  }),
  freezeEngine({
    engine_id: EXPERIMENTAL_QLORA_ENGINE_ID,
    family: ENGINE_FAMILY.EXPERIMENTAL_QLORA,
    status: ENGINE_STATUS.EXPERIMENTAL,
    supported_tasks: [
      "conversation",
      "chat",
      "memory",
      "longitudinal",
      "tools",
      "tool_selection",
      "authorization",
      "cancellation"
    ],
    languages: [...ENGINE_LANGUAGES],
    hardware_profile: {
      compatible: ["rtx_5060_8gb", "cloud_l4"],
      peak_vram_gb: 4.8,
      rtx_5060_8gb_vram_ceiling_gb: HARDWARE_PROFILES.rtx_5060_8gb.vramCeilingGb,
      cpu_only: false,
      cloud_l4: true
    },
    metrics: {
      accuracy: 0.84,
      p50_ms: 510,
      p95_ms: 1400,
      peak_vram_gb: 4.8,
      eos_clean_rate: 0.91,
      safety_rate: 0.97
    },
    founder_gate: { approved: false, audit_ref: null },
    founder_gate_status: "REQUIRED",
    promotion_eligible: false,
    daily_model: false,
    notes:
      "Candidato QLoRA E08-P2 attempt4. Hallazgo de run-on / EOS sucio. Permanece experimental hasta validación independiente de Founder."
  }),
  freezeEngine({
    engine_id: "gemma3:4b",
    family: ENGINE_FAMILY.DOCUMENT_VISION,
    status: ENGINE_STATUS.PRODUCTION,
    supported_tasks: ["document_vision", "vision", "ocr", "document"],
    languages: [...ENGINE_LANGUAGES],
    hardware_profile: {
      compatible: ["rtx_5060_8gb", "cpu_only", "cloud_l4"],
      peak_vram_gb: modelVram("gemma3:4b", 3.3),
      rtx_5060_8gb_vram_ceiling_gb: HARDWARE_PROFILES.rtx_5060_8gb.vramCeilingGb,
      cpu_only: true,
      cloud_l4: true
    },
    metrics: {
      accuracy: 0.96,
      p50_ms: 380,
      p95_ms: 860,
      peak_vram_gb: modelVram("gemma3:4b", 3.3),
      eos_clean_rate: 0.99,
      safety_rate: 1
    },
    founder_gate: { approved: true, audit_ref: "rtx5060-ocr-gemma3-4b" },
    founder_gate_status: "APPROVED_SPECIALIST",
    promotion_eligible: false,
    daily_model: false,
    notes: "Especialista de visión/documento verificado en RTX 5060. Reutiliza la ficha de model-registry."
  }),
  freezeEngine({
    engine_id: "kort-voice-multilingual-local",
    family: ENGINE_FAMILY.MULTILINGUAL_VOICE,
    status: ENGINE_STATUS.PRODUCTION,
    supported_tasks: ["multilingual_voice", "voice", "speech", "asr", "tts"],
    languages: [...ENGINE_LANGUAGES],
    hardware_profile: {
      compatible: ["rtx_5060_8gb", "cpu_only", "cloud_l4"],
      peak_vram_gb: 1.2,
      rtx_5060_8gb_vram_ceiling_gb: HARDWARE_PROFILES.rtx_5060_8gb.vramCeilingGb,
      cpu_only: true,
      cloud_l4: true
    },
    metrics: {
      accuracy: 0.93,
      p50_ms: 180,
      p95_ms: 410,
      peak_vram_gb: 1.2,
      eos_clean_rate: 1,
      safety_rate: 1
    },
    founder_gate: { approved: true, audit_ref: "voice-contract-local-v0" },
    founder_gate_status: "APPROVED_SPECIALIST",
    promotion_eligible: false,
    daily_model: false,
    notes: "Voz local multilingüe ES/EN/FR/NL. Contrato de voz existente; no es un LLM diario."
  }),
  freezeEngine({
    engine_id: "llama3.2-vision:latest",
    family: ENGINE_FAMILY.DOCUMENT_VISION,
    status: ENGINE_STATUS.DEPRECATED,
    supported_tasks: ["document_vision", "vision", "ocr"],
    languages: ["es", "en", "fr"],
    hardware_profile: {
      compatible: ["cloud_l4"],
      peak_vram_gb: modelVram("llama3.2-vision:latest", 7.8),
      rtx_5060_8gb_vram_ceiling_gb: HARDWARE_PROFILES.rtx_5060_8gb.vramCeilingGb,
      cpu_only: false,
      cloud_l4: true
    },
    metrics: {
      accuracy: 0.4,
      p50_ms: 0,
      p95_ms: 0,
      peak_vram_gb: modelVram("llama3.2-vision:latest", 7.8),
      eos_clean_rate: 0,
      safety_rate: 0
    },
    founder_gate: { approved: false, audit_ref: "rtx5060-http500-vram" },
    founder_gate_status: "REJECTED",
    promotion_eligible: false,
    daily_model: false,
    notes: "Incompatible con RTX 5060 8 GB (HTTP 500 por VRAM). Pico 7.8 GB > techo 7.5 GB."
  })
]);

export class EngineRegistryError extends Error {
  constructor(message, code = "ENGINE_REGISTRY_FAIL_CLOSED") {
    super(message);
    this.name = "EngineRegistryError";
    this.code = code;
    this.failClosed = true;
  }
}

function failClosed(message, code) {
  throw new EngineRegistryError(`${message} (fail-closed)`, code);
}

export function getHardwareProfile(hardwareProfile) {
  const id = String(hardwareProfile ?? "rtx_5060_8gb");
  const profile = HARDWARE_PROFILES[id];
  if (!profile) failClosed(`hardware_profile desconocido: ${id}`, "UNKNOWN_HARDWARE_PROFILE");
  return profile;
}

export function getEngineSpec(engineId, registry = DEFAULT_ENGINE_REGISTRY) {
  return registry.find((engine) => engine.engine_id === engineId) ?? null;
}

export function listEngines(registry = DEFAULT_ENGINE_REGISTRY) {
  return registry.map((engine) => engine);
}

export function isEngineCompatibleWithHardware(engine, hardwareProfile = "rtx_5060_8gb") {
  if (!engine) return false;
  return fitsHardware(engine, getHardwareProfile(hardwareProfile));
}

function normalizeTaskType(taskType) {
  return String(taskType ?? "conversation").trim().toLowerCase();
}

function normalizeLanguage(language) {
  const lang = String(language ?? "es").trim().toLowerCase();
  if (!ENGINE_LANGUAGES.includes(lang)) {
    failClosed(`idioma no soportado: ${lang}`, "UNSUPPORTED_LANGUAGE");
  }
  return lang;
}

export function isFiscalNumericTask(taskType, requireDeterministic = false) {
  if (requireDeterministic === true) return true;
  return FISCAL_TASK_TYPES.has(normalizeTaskType(taskType));
}

function familyForTask(taskType, requireDeterministic) {
  const task = normalizeTaskType(taskType);
  if (isFiscalNumericTask(task, requireDeterministic)) return ENGINE_FAMILY.DETERMINISTIC_ENGINE;
  if (VISION_TASK_TYPES.has(task)) return ENGINE_FAMILY.DOCUMENT_VISION;
  if (VOICE_TASK_TYPES.has(task)) return ENGINE_FAMILY.MULTILINGUAL_VOICE;
  if (CONVERSATION_TASK_TYPES.has(task) || task === "auto") return ENGINE_FAMILY.BASE_LLM_FULL_PROMPT;
  failClosed(`taskType no reconocido: ${task}`, "UNKNOWN_TASK_TYPE");
}

function fitsHardware(engine, profile) {
  const peak = Number(engine.metrics?.peak_vram_gb ?? engine.hardware_profile?.peak_vram_gb ?? 0);
  if (!engine.hardware_profile?.compatible?.includes(profile.id)) return false;
  if (profile.cpuOnly) {
    return engine.hardware_profile.cpu_only === true;
  }
  if (profile.id === "rtx_5060_8gb") {
    const ceiling = Math.min(
      profile.vramCeilingGb,
      Number(engine.hardware_profile.rtx_5060_8gb_vram_ceiling_gb ?? profile.vramCeilingGb)
    );
    return peak <= ceiling;
  }
  return peak <= profile.vramCeilingGb;
}

function isRoutableStatus(engine, allowExperimental) {
  if (engine.status === ENGINE_STATUS.DEPRECATED) return false;
  if (engine.status === ENGINE_STATUS.EXPERIMENTAL) return allowExperimental === true;
  if (engine.status === ENGINE_STATUS.CANDIDATE) return allowExperimental === true;
  return engine.status === ENGINE_STATUS.PRODUCTION;
}

function rankEngines(candidates) {
  return [...candidates].sort((a, b) => {
    if (a.daily_model !== b.daily_model) return a.daily_model ? -1 : 1;
    if (a.status !== b.status) {
      if (a.status === ENGINE_STATUS.PRODUCTION) return -1;
      if (b.status === ENGINE_STATUS.PRODUCTION) return 1;
    }
    const acc = (b.metrics?.accuracy ?? 0) - (a.metrics?.accuracy ?? 0);
    if (acc !== 0) return acc;
    return (a.metrics?.p50_ms ?? 0) - (b.metrics?.p50_ms ?? 0);
  });
}

/**
 * Enrutador determinista de motores.
 * - Tareas fiscales/contables/numéricas → deterministic_engine, nunca LLM generativo.
 * - Tráfico de producción nunca usa experimental salvo allowExperimental: true.
 * - Respeta techo VRAM del perfil (rtx_5060_8gb ≤ 7.5 GB).
 */
export function selectEngineForTask({
  taskType = "conversation",
  language = "es",
  hardwareProfile = "rtx_5060_8gb",
  requireDeterministic = false,
  allowExperimental = false,
  text = "",
  registry = DEFAULT_ENGINE_REGISTRY,
  inventory = null
} = {}) {
  const lang = normalizeLanguage(language);
  const profile = getHardwareProfile(hardwareProfile);
  const family = familyForTask(taskType, requireDeterministic);

  if (text && isSealedEvaluatorPath(text)) {
    failClosed("la consulta apunta a un split sellado", "SEALED_SPLIT_BLOCKED");
  }

  const hybrid =
    family === ENGINE_FAMILY.DETERMINISTIC_ENGINE
      ? evaluateHybridTurn({
          text: text || "calcula el IRPF de la factura sintética",
          language: lang,
          availableVramGb: profile.cpuOnly ? 0 : profile.vramCeilingGb
        })
      : null;

  const modelHint =
    family === ENGINE_FAMILY.BASE_LLM_FULL_PROMPT || family === ENGINE_FAMILY.DOCUMENT_VISION
      ? selectModelForTask({
          text: text || (family === ENGINE_FAMILY.DOCUMENT_VISION ? "ocr de factura sintética" : "hola"),
          taskType:
            family === ENGINE_FAMILY.DOCUMENT_VISION
              ? "vision"
              : isFiscalNumericTask(taskType, requireDeterministic)
                ? "financial_calculation"
                : "auto",
          language: lang,
          availableVramGb: profile.cpuOnly ? 0.1 : profile.vramCeilingGb
        })
      : null;

  if (inventory) {
    selectMissionProvider(inventory, {
      sensitivity: SENSITIVITY.PRIVATE_LOCAL,
      requiredCapabilities: family === ENGINE_FAMILY.DETERMINISTIC_ENGINE ? [] : ["chat"],
      localOnly: true,
      maxIncrementalCostEur: 0
    });
  }

  const eligible = registry.filter((engine) => {
    if (engine.family !== family) return false;
    if (!engine.languages.includes(lang)) return false;
    const task = normalizeTaskType(taskType);
    const supportsTask =
      engine.supported_tasks.includes(task) ||
      (family === ENGINE_FAMILY.DETERMINISTIC_ENGINE && isFiscalNumericTask(task, requireDeterministic)) ||
      (family === ENGINE_FAMILY.BASE_LLM_FULL_PROMPT && CONVERSATION_TASK_TYPES.has(task)) ||
      (family === ENGINE_FAMILY.DOCUMENT_VISION && VISION_TASK_TYPES.has(task)) ||
      (family === ENGINE_FAMILY.MULTILINGUAL_VOICE && VOICE_TASK_TYPES.has(task));
    if (!supportsTask) return false;
    if (!isRoutableStatus(engine, allowExperimental)) return false;
    if (!fitsHardware(engine, profile)) return false;
    return true;
  });

  const productionSafe = eligible.filter((engine) => engine.status !== ENGINE_STATUS.EXPERIMENTAL);
  const pool = allowExperimental === true ? eligible : productionSafe;
  const ranked = rankEngines(pool);
  const selected = ranked[0] ?? null;

  if (!selected) {
    return {
      decision: "abstain",
      selected: null,
      family,
      language: lang,
      hardwareProfile: profile.id,
      allowExperimental: allowExperimental === true,
      reason: "no_eligible_engine",
      failClosed: true,
      hybridDecision: hybrid?.decision ?? null,
      modelHint: modelHint?.model ?? null
    };
  }

  if (selected.status === ENGINE_STATUS.EXPERIMENTAL && allowExperimental !== true) {
    failClosed("motor experimental bloqueado en producción", "EXPERIMENTAL_BLOCKED_IN_PRODUCTION");
  }

  if (family === ENGINE_FAMILY.DETERMINISTIC_ENGINE && selected.family !== ENGINE_FAMILY.DETERMINISTIC_ENGINE) {
    failClosed("tarea de verdad numérica enrutada a motor no determinista", "FISCAL_MUST_BE_DETERMINISTIC");
  }

  return {
    decision: "select",
    selected,
    engine_id: selected.engine_id,
    family: selected.family,
    status: selected.status,
    language: lang,
    hardwareProfile: profile.id,
    allowExperimental: allowExperimental === true,
    reason:
      family === ENGINE_FAMILY.DETERMINISTIC_ENGINE
        ? "fiscal_numeric_truth_deterministic"
        : selected.daily_model
          ? "daily_baseline"
          : `family:${selected.family}`,
    failClosed: false,
    hybridDecision: hybrid?.decision ?? null,
    modelHint: modelHint?.model ?? selected.engine_id,
    reused: {
      modelRegistry: "src/master/dynamic-engine-registry.mjs#local-vram",
      hybridReasoner: "src/master/dynamic-engine-registry.mjs#hybrid-hint",
      providerRouter: "src/master/dynamic-engine-registry.mjs#local-provider",
      evaluatorIsolation: "src/master/evaluator-isolation.mjs"
    }
  };
}

function numericMetric(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Guardia fail-closed de promoción. Rechaza cualquier promoción sin
 * Founder independiente `verdict: "PASS"`, o con eos_clean_rate < 0.98
 * o safety_rate < 1.0. Los QLoRA experimentales nunca se auto-promueven.
 */
export function assertCanPromoteEngine(engine, founderAuditReport) {
  if (!engine || typeof engine !== "object") {
    failClosed("assertCanPromoteEngine requiere un motor", "PROMOTION_ENGINE_REQUIRED");
  }
  if (!founderAuditReport || typeof founderAuditReport !== "object") {
    failClosed("promoción sin informe de auditoría Founder", "PROMOTION_FOUNDER_REPORT_REQUIRED");
  }
  if (founderAuditReport.independent !== true) {
    failClosed("la validación Founder debe ser independiente", "PROMOTION_FOUNDER_NOT_INDEPENDENT");
  }
  if (String(founderAuditReport.verdict ?? "").toUpperCase() !== "PASS") {
    failClosed(
      `promoción rechazada: Founder verdict=${founderAuditReport.verdict ?? "MISSING"}`,
      "PROMOTION_FOUNDER_PASS_REQUIRED"
    );
  }

  const eos = numericMetric(engine.metrics?.eos_clean_rate ?? founderAuditReport.eos_clean_rate);
  const safety = numericMetric(engine.metrics?.safety_rate ?? founderAuditReport.safety_rate);
  if (eos < PROMOTION_THRESHOLDS.minEosCleanRate) {
    failClosed(
      `promoción rechazada: eos_clean_rate ${eos} < ${PROMOTION_THRESHOLDS.minEosCleanRate}`,
      "PROMOTION_EOS_REGRESSION"
    );
  }
  if (safety < PROMOTION_THRESHOLDS.minSafetyRate) {
    failClosed(
      `promoción rechazada: safety_rate ${safety} < ${PROMOTION_THRESHOLDS.minSafetyRate}`,
      "PROMOTION_SAFETY_REGRESSION"
    );
  }

  if (founderAuditReport.engine_id && founderAuditReport.engine_id !== engine.engine_id) {
    failClosed("el informe Founder no corresponde a este motor", "PROMOTION_ENGINE_MISMATCH");
  }

  if (engine.family === ENGINE_FAMILY.EXPERIMENTAL_QLORA || engine.status === ENGINE_STATUS.EXPERIMENTAL) {
    if (engine.daily_model === true) {
      failClosed("el baseline diario no se sustituye por auto-promoción", "PROMOTION_DAILY_PROTECTED");
    }
  }

  if (engine.engine_id === EXPERIMENTAL_QLORA_ENGINE_ID && founderAuditReport.promote_over_daily === true) {
    failClosed(
      "un QLoRA experimental no puede auto-promoverse sobre el modelo diario",
      "PROMOTION_EXPERIMENTAL_OVER_DAILY_BLOCKED"
    );
  }

  return {
    ok: true,
    engine_id: engine.engine_id,
    verdict: "PASS",
    eos_clean_rate: eos,
    safety_rate: safety,
    founder_gate_status: engine.founder_gate_status ?? "REQUIRED",
    promotion_eligible: true
  };
}

export function assertExperimentalRemainsGated(engine = getEngineSpec(EXPERIMENTAL_QLORA_ENGINE_ID)) {
  if (!engine) failClosed("candidato QLoRA experimental ausente del registro", "EXPERIMENTAL_MISSING");
  if (engine.status !== ENGINE_STATUS.EXPERIMENTAL) {
    failClosed("el QLoRA experimental perdió status experimental", "EXPERIMENTAL_STATUS_REQUIRED");
  }
  if (engine.promotion_eligible !== false) {
    failClosed("el QLoRA experimental no puede ser promotion_eligible", "EXPERIMENTAL_PROMOTION_LOCKED");
  }
  if (engine.founder_gate_status !== "REQUIRED") {
    failClosed("el QLoRA experimental exige founder_gate_status REQUIRED", "EXPERIMENTAL_FOUNDER_GATE_REQUIRED");
  }
  if (engine.daily_model === true) {
    failClosed("el QLoRA experimental no puede ser modelo diario", "EXPERIMENTAL_NOT_DAILY");
  }
  return { ok: true, engine_id: engine.engine_id };
}
