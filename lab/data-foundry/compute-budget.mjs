import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../../src/durable-file.mjs";

/**
 * Gobernanza de presupuesto mensual de computación Google Colab (Google AI Pro: 200 CCU/mes)
 * para Kort Data Foundry, Kortia, Founder y optimización de modelos locales.
 *
 * Reglas inmutables:
 * 1. NUNCA adquirir unidades adicionales ni cambiar de plan sin autorización humana explícita.
 * 2. Priorizar CPU local / RTX 5060 local (0 CCU) y Colab CPU antes que cualquier GPU de pago.
 * 3. Bloquear experimentos redundantes por fingerprint determinista.
 * 4. Exigir checkpoints periódicos obligatorios en toda ejecución GPU > 0.5 CCU o > 15 min.
 * 5. Distinguir siempre entre estimaciones de referencia y saldos/tasas verificados en la cuenta real.
 */

export const DOCUMENTED_GOOGLE_AI_PRO_MONTHLY_CCU = 200;
export const CCU_ROLLOVER_EXPIRY_DAYS = 90;

export const WORKSTREAMS = Object.freeze({
  KORT_TRAINING: "kort_training",
  LOCAL_MODEL_OPTIMIZATION: "local_model_optimization",
  SYNTHETIC_DATA_GENERATION: "synthetic_data_generation",
  KORTIA_ENGINES_EVAL: "kortia_engines_eval",
  FOUNDER_EVAL: "founder_eval",
  CONTINGENCY_RESERVE: "contingency_reserve"
});

export const DEFAULT_MONTHLY_ALLOCATION = Object.freeze({
  [WORKSTREAMS.KORT_TRAINING]: Object.freeze({
    id: WORKSTREAMS.KORT_TRAINING,
    label: "Entrenamiento de Kort (QLoRA / LoRA / DPO ligero)",
    sharePct: 45,
    baseCcu: 90,
    defaultComputeTarget: "COLAB_T4",
    allowedAccelerators: Object.freeze(["LOCAL_RTX_5060", "COLAB_CPU", "COLAB_T4", "COLAB_L4", "COLAB_A100_40GB"]),
    cpuFirstNote: "Validación SHA-256, tokenización y smoke test 0.8B en CPU/RTX 5060 local (0 CCU); T4/L4 para QLoRA real."
  }),
  [WORKSTREAMS.LOCAL_MODEL_OPTIMIZATION]: Object.freeze({
    id: WORKSTREAMS.LOCAL_MODEL_OPTIMIZATION,
    label: "Optimización de modelos locales (GGUF/INT4, destilación, ablación)",
    sharePct: 20,
    baseCcu: 40,
    defaultComputeTarget: "LOCAL_RTX_5060",
    allowedAccelerators: Object.freeze(["LOCAL_CPU", "LOCAL_RTX_5060", "COLAB_CPU", "COLAB_T4", "COLAB_L4"]),
    cpuFirstNote: "Cuantización llama.cpp/GGUF y benchmarks Acer/Pixel en local (0 CCU); Colab T4/L4 solo para merge/destilación > 8 GB VRAM."
  }),
  [WORKSTREAMS.SYNTHETIC_DATA_GENERATION]: Object.freeze({
    id: WORKSTREAMS.SYNTHETIC_DATA_GENERATION,
    label: "Generación de datos sintéticos (Kort Data Foundry)",
    sharePct: 15,
    baseCcu: 30,
    defaultComputeTarget: "LOCAL_CPU",
    allowedAccelerators: Object.freeze(["LOCAL_CPU", "LOCAL_RTX_5060", "COLAB_CPU", "COLAB_T4", "COLAB_L4"]),
    cpuFirstNote: "Plantillas, deduplicación, filtro PII y teacher 4B–8B en local (0 CCU); Colab solo para lotes grandes o teacher Apache-2.0 > 8 GB."
  }),
  [WORKSTREAMS.KORTIA_ENGINES_EVAL]: Object.freeze({
    id: WORKSTREAMS.KORTIA_ENGINES_EVAL,
    label: "Mejora y evaluación de motores de Kortia",
    sharePct: 5,
    baseCcu: 10,
    defaultComputeTarget: "LOCAL_CPU",
    allowedAccelerators: Object.freeze(["LOCAL_CPU", "LOCAL_RTX_5060", "COLAB_CPU", "COLAB_T4"]),
    cpuFirstNote: "95 % CPU local (motores fiscales/financieros deterministas < 1 ms). GPU solo para evaluar prudencia financiera en LLM candidato."
  }),
  [WORKSTREAMS.FOUNDER_EVAL]: Object.freeze({
    id: WORKSTREAMS.FOUNDER_EVAL,
    label: "Evaluación de Founder (FOL, gobernanza, seguridad adversarial)",
    sharePct: 5,
    baseCcu: 10,
    defaultComputeTarget: "LOCAL_CPU",
    allowedAccelerators: Object.freeze(["LOCAL_CPU", "LOCAL_RTX_5060", "COLAB_CPU", "COLAB_T4"]),
    cpuFirstNote: "95 % CPU local (contratos FOL, recibos y guardas). GPU solo para red-teaming / prompt-injection sobre modelo candidato."
  }),
  [WORKSTREAMS.CONTINGENCY_RESERVE]: Object.freeze({
    id: WORKSTREAMS.CONTINGENCY_RESERVE,
    label: "Reserva de contingencia y recuperación ante desconexiones",
    sharePct: 10,
    baseCcu: 20,
    defaultComputeTarget: "COLAB_T4",
    allowedAccelerators: Object.freeze(["COLAB_CPU", "COLAB_T4", "COLAB_L4"]),
    cpuFirstNote: "Bloqueada tras el umbral del 90 %; requiere aprobación humana explícita para desbloquearse."
  })
});

/**
 * Tasas de referencia por acelerador.
 * IMPORTANTE: Google no publica una tabla estática fija de CCU/hora; las tasas son dinámicas.
 * `verifiedCcuPerHour` permanece `null` hasta verificar en la cuenta real de Colab (Entorno -> Ver recursos).
 */
export const DEFAULT_ACCELERATOR_CATALOG = Object.freeze({
  LOCAL_CPU: Object.freeze({
    id: "LOCAL_CPU",
    provider: "local_acer",
    isGpu: false,
    requiresHighTierApproval: false,
    estimatedCcuPerHourMin: 0,
    estimatedCcuPerHourMax: 0,
    planningCcuPerHour: 0,
    verifiedCcuPerHour: 0,
    vramGb: 0,
    recommendedFor: "Motores Kortia, gobernanza Founder, build-datasets, SHA-256, cuantización CPU."
  }),
  LOCAL_RTX_5060: Object.freeze({
    id: "LOCAL_RTX_5060",
    provider: "local_acer",
    isGpu: true,
    requiresHighTierApproval: false,
    estimatedCcuPerHourMin: 0,
    estimatedCcuPerHourMax: 0,
    planningCcuPerHour: 0,
    verifiedCcuPerHour: 0,
    vramGb: 8,
    recommendedFor: "Inferencia Ollama (qwen3.5:4b, qwen3:8b, gemma3:4b), smoke tests QLoRA 0.8B, ablaciones locales."
  }),
  COLAB_CPU: Object.freeze({
    id: "COLAB_CPU",
    provider: "google_colab",
    isGpu: false,
    requiresHighTierApproval: false,
    estimatedCcuPerHourMin: 0,
    estimatedCcuPerHourMax: 0.08,
    planningCcuPerHour: 0.08,
    verifiedCcuPerHour: null,
    vramGb: 0,
    recommendedFor: "Preparación de notebooks, verificación SHA-256 en Drive, empaquetado sin GPU."
  }),
  COLAB_T4: Object.freeze({
    id: "COLAB_T4",
    provider: "google_colab",
    isGpu: true,
    requiresHighTierApproval: false,
    estimatedCcuPerHourMin: 1.1,
    estimatedCcuPerHourMax: 1.8,
    planningCcuPerHour: 1.5,
    verifiedCcuPerHour: null,
    vramGb: 16,
    recommendedFor: "Acelerador primario para QLoRA 0.8B–4B, DPO ligero y evaluaciones LLM en lote."
  }),
  COLAB_L4: Object.freeze({
    id: "COLAB_L4",
    provider: "google_colab",
    isGpu: true,
    requiresHighTierApproval: false,
    estimatedCcuPerHourMin: 1.7,
    estimatedCcuPerHourMax: 3.0,
    planningCcuPerHour: 2.5,
    verifiedCcuPerHour: null,
    vramGb: 24,
    recommendedFor: "BF16/FlashAttention para 4B, contextos largos (>= 2048) o teacher sintético Apache-2.0 de 8B–14B."
  }),
  COLAB_TPU_V5E: Object.freeze({
    id: "COLAB_TPU_V5E",
    provider: "google_colab",
    isGpu: true,
    requiresHighTierApproval: true,
    estimatedCcuPerHourMin: 2.5,
    estimatedCcuPerHourMax: 3.5,
    planningCcuPerHour: 2.9,
    verifiedCcuPerHour: null,
    vramGb: 16,
    recommendedFor: "Solo cargas JAX/PyTorch-XLA específicamente adaptadas (no recomendado para QLoRA bitsandbytes)."
  }),
  COLAB_A100_40GB: Object.freeze({
    id: "COLAB_A100_40GB",
    provider: "google_colab",
    isGpu: true,
    requiresHighTierApproval: true,
    estimatedCcuPerHourMin: 5.3,
    estimatedCcuPerHourMax: 13.0,
    planningCcuPerHour: 10.0,
    verifiedCcuPerHour: null,
    vramGb: 40,
    recommendedFor: "BLOQUEADO por defecto. Solo hitos críticos justificados que no quepan en L4 (requiere aprobación explícita)."
  }),
  COLAB_A100_80GB: Object.freeze({
    id: "COLAB_A100_80GB",
    provider: "google_colab",
    isGpu: true,
    requiresHighTierApproval: true,
    estimatedCcuPerHourMin: 6.8,
    estimatedCcuPerHourMax: 15.0,
    planningCcuPerHour: 12.0,
    verifiedCcuPerHour: null,
    vramGb: 80,
    recommendedFor: "BLOQUEADO por defecto. Consume presupuesto demasiado rápido para modelos pequeños."
  }),
  COLAB_H100: Object.freeze({
    id: "COLAB_H100",
    provider: "google_colab",
    isGpu: true,
    requiresHighTierApproval: true,
    estimatedCcuPerHourMin: 18.0,
    estimatedCcuPerHourMax: 25.0,
    planningCcuPerHour: 20.0,
    verifiedCcuPerHour: null,
    vramGb: 80,
    recommendedFor: "PROHIBIDO en operación rutinaria. Agotaría 200 CCU en ~10 horas."
  })
});

export const CPU_ONLY_TASK_TYPES = Object.freeze(
  new Set([
    "dataset_build",
    "manifest_sha256",
    "pii_scan",
    "anti_leakage_check",
    "deterministic_eval",
    "kortia_formula_test",
    "kortia_normative_regression",
    "founder_fol_test",
    "founder_contract_audit",
    "gguf_quantize_cpu",
    "cpu_latency_benchmark"
  ])
);

export const PRIORITY_TIERS = Object.freeze({
  P1_HIGH_VALUE: "P1_HIGH_VALUE",
  P2_STANDARD: "P2_STANDARD",
  P3_EXPLORATORY: "P3_EXPLORATORY"
});

function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

/**
 * Huella determinista para detectar experimentos redundantes antes de gastar CCU.
 */
export function computeExperimentFingerprint({
  workstream = "",
  taskType = "",
  baseModel = "",
  datasetSha256 = "",
  hyperparams = {},
  evalTarget = ""
} = {}) {
  const canonical = stableStringify({
    workstream: String(workstream).trim().toLowerCase(),
    taskType: String(taskType).trim().toLowerCase(),
    baseModel: String(baseModel).trim().toLowerCase(),
    datasetSha256: String(datasetSha256).trim().toLowerCase(),
    hyperparams,
    evalTarget: String(evalTarget).trim().toLowerCase()
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex").slice(0, 20);
}

/**
 * Escala el presupuesto mensual a partir del saldo disponible real (o 200 CCU documentados si está pendiente).
 */
export function computeBudgetCaps(totalAvailableCcu = DOCUMENTED_GOOGLE_AI_PRO_MONTHLY_CCU) {
  const total = Math.max(0, Number(totalAvailableCcu) || 0);
  const caps = {};
  let allocated = 0;
  const entries = Object.values(DEFAULT_MONTHLY_ALLOCATION);
  for (let i = 0; i < entries.length; i += 1) {
    const item = entries[i];
    const cap =
      i === entries.length - 1
        ? Number((total - allocated).toFixed(2))
        : Number(((total * item.sharePct) / 100).toFixed(2));
    allocated = Number((allocated + cap).toFixed(2));
    caps[item.id] = {
      ...item,
      allocatedCcu: cap
    };
  }
  const reserveCcu = caps[WORKSTREAMS.CONTINGENCY_RESERVE]?.allocatedCcu ?? 0;
  return {
    totalAvailableCcu: total,
    operationalCapCcu: Number((total - reserveCcu).toFixed(2)),
    contingencyReserveCcu: reserveCcu,
    byWorkstream: caps
  };
}

/**
 * Abre o crea un registro durable de presupuesto y gobernanza de cómputo Colab.
 */
export async function openComputeBudgetLedger({
  dir,
  filename = "colab-compute-budget-ledger.json",
  now = () => Date.now()
} = {}) {
  if (!dir) throw new Error("Se requiere dir para colab-compute-budget-ledger");
  const filePath = path.join(dir, filename);

  let state = {
    version: 1,
    autoPurchaseAllowed: false,
    account: {
      plan: "Google AI Pro",
      documentedMonthlyGrantCcu: DOCUMENTED_GOOGLE_AI_PRO_MONTHLY_CCU,
      rolloverExpiryDays: CCU_ROLLOVER_EXPIRY_DAYS,
      verificationStatus: "PENDING_USER_LOGIN_VERIFICATION",
      verifiedAvailableCcu: null,
      renewalDate: null,
      verifiedAt: null,
      verificationSource: null
    },
    accelerators: structuredClone(DEFAULT_ACCELERATOR_CATALOG),
    experiments: []
  };

  async function load() {
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 1 && parsed.account) {
        state = {
          ...parsed,
          autoPurchaseAllowed: false,
          accelerators: {
            ...structuredClone(DEFAULT_ACCELERATOR_CATALOG),
            ...(parsed.accelerators ?? {})
          },
          experiments: Array.isArray(parsed.experiments) ? parsed.experiments : []
        };
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  async function save() {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeAtomic(filePath, `${JSON.stringify(state, null, 2)}\n`);
  }

  await load();

  function effectiveRate(acceleratorId) {
    const spec = state.accelerators[acceleratorId];
    if (!spec) return null;
    if (typeof spec.verifiedCcuPerHour === "number") return spec.verifiedCcuPerHour;
    return spec.planningCcuPerHour;
  }

  function currentBudgetBasisCcu() {
    if (typeof state.account.verifiedAvailableCcu === "number") {
      return state.account.verifiedAvailableCcu;
    }
    return state.account.documentedMonthlyGrantCcu;
  }

  function summarizeUsage() {
    const caps = computeBudgetCaps(currentBudgetBasisCcu());
    const spentByWorkstream = {};
    const reservedByWorkstream = {};
    for (const id of Object.keys(DEFAULT_MONTHLY_ALLOCATION)) {
      spentByWorkstream[id] = 0;
      reservedByWorkstream[id] = 0;
    }

    let totalSpentCcu = 0;
    let totalReservedCcu = 0;

    for (const exp of state.experiments) {
      const ws = exp.workstream;
      if (!(ws in spentByWorkstream)) continue;
      if (exp.status === "completed" || exp.status === "aborted" || exp.status === "paused") {
        const spent = Number(exp.actualCcuSpent ?? 0);
        spentByWorkstream[ws] = Number((spentByWorkstream[ws] + spent).toFixed(3));
        totalSpentCcu = Number((totalSpentCcu + spent).toFixed(3));
      } else if (exp.status === "approved" || exp.status === "running") {
        const spent = Number(exp.actualCcuSpent ?? 0);
        const rem = Math.max(0, Number(exp.estimatedCcu ?? 0) - spent);
        spentByWorkstream[ws] = Number((spentByWorkstream[ws] + spent).toFixed(3));
        reservedByWorkstream[ws] = Number((reservedByWorkstream[ws] + rem).toFixed(3));
        totalSpentCcu = Number((totalSpentCcu + spent).toFixed(3));
        totalReservedCcu = Number((totalReservedCcu + rem).toFixed(3));
      }
    }

    const committedCcu = Number((totalSpentCcu + totalReservedCcu).toFixed(3));
    const remainingTotalCcu = Number(Math.max(0, caps.totalAvailableCcu - committedCcu).toFixed(3));
    const remainingOperationalCcu = Number(Math.max(0, caps.operationalCapCcu - committedCcu).toFixed(3));
    const remainingPct = caps.totalAvailableCcu > 0
      ? Number(((remainingTotalCcu / caps.totalAvailableCcu) * 100).toFixed(1))
      : 0;

    const byWorkstream = {};
    for (const [wsId, wsCap] of Object.entries(caps.byWorkstream)) {
      const used = Number(((spentByWorkstream[wsId] ?? 0) + (reservedByWorkstream[wsId] ?? 0)).toFixed(3));
      byWorkstream[wsId] = {
        ...wsCap,
        spentCcu: spentByWorkstream[wsId] ?? 0,
        reservedCcu: reservedByWorkstream[wsId] ?? 0,
        remainingCcu: Number(Math.max(0, wsCap.allocatedCcu - used).toFixed(3))
      };
    }

    return {
      verificationStatus: state.account.verificationStatus,
      isAccountVerified: state.account.verificationStatus === "VERIFIED",
      plan: state.account.plan,
      renewalDate: state.account.renewalDate,
      budgetBasisCcu: caps.totalAvailableCcu,
      operationalCapCcu: caps.operationalCapCcu,
      contingencyReserveCcu: caps.contingencyReserveCcu,
      totalSpentCcu,
      totalReservedCcu,
      committedCcu,
      remainingTotalCcu,
      remainingOperationalCcu,
      remainingPct,
      autoPurchaseAllowed: false,
      byWorkstream
    };
  }

  /**
   * Evalúa si un experimento propuesto cumple todas las guardas de cómputo y presupuesto.
   */
  function evaluateExperimentRequest(request = {}) {
    const workstream = request.workstream;
    const wsSpec = DEFAULT_MONTHLY_ALLOCATION[workstream];
    if (!wsSpec) {
      return {
        decision: "BLOCKED_INVALID_WORKSTREAM",
        allowed: false,
        autoPurchaseAllowed: false,
        reason: `Workstream desconocido: ${workstream}`
      };
    }

    const acceleratorId = request.accelerator ?? wsSpec.defaultComputeTarget;
    const accSpec = state.accelerators[acceleratorId];
    if (!accSpec) {
      return {
        decision: "BLOCKED_INVALID_ACCELERATOR",
        allowed: false,
        autoPurchaseAllowed: false,
        reason: `Acelerador desconocido: ${acceleratorId}`
      };
    }

    const taskType = String(request.taskType ?? "").trim().toLowerCase();
    const isColabPaidGpu = accSpec.provider === "google_colab" && accSpec.isGpu;

    // 1. Regla CPU-first / local-first: nunca quemar CCU de GPU si CPU/local basta
    if (isColabPaidGpu && (request.requiresGpu === false || CPU_ONLY_TASK_TYPES.has(taskType))) {
      return {
        decision: "REDIRECT_TO_CPU_OR_LOCAL",
        allowed: false,
        recommendedAccelerator: taskType.includes("benchmark") ? "LOCAL_RTX_5060" : "LOCAL_CPU",
        estimatedCcuSaved: Number(((request.estimatedHours ?? 1) * effectiveRate(acceleratorId)).toFixed(2)),
        autoPurchaseAllowed: false,
        reason: `La tarea '${taskType || "sin_tipo"}' no requiere GPU de Colab; ejecutar en CPU/local a 0 CCU.`
      };
    }

    // 2. Puerta anti-redundancia por fingerprint
    const fingerprint = computeExperimentFingerprint({
      workstream,
      taskType,
      baseModel: request.baseModel,
      datasetSha256: request.datasetSha256,
      hyperparams: request.hyperparams ?? {},
      evalTarget: request.evalTarget
    });

    const duplicate = state.experiments.find(
      (e) =>
        e.fingerprint === fingerprint &&
        (e.status === "completed" || e.status === "running" || e.status === "approved")
    );
    if (duplicate && !request.forceRerunJustification) {
      return {
        decision: "BLOCKED_REDUNDANT_EXPERIMENT",
        allowed: false,
        fingerprint,
        existingExperimentId: duplicate.id,
        existingStatus: duplicate.status,
        autoPurchaseAllowed: false,
        reason: `Experimento equivalente ya existe (${duplicate.id}, estado=${duplicate.status}). No se repiten pruebas redundantes.`
      };
    }

    // 3. Priorización de alto valor para cargas GPU en Colab
    const priority = request.priority ?? PRIORITY_TIERS.P2_STANDARD;
    const summary = summarizeUsage();
    if (isColabPaidGpu) {
      if (!request.hypothesis || !request.expectedGainMetric || !request.baselineRef) {
        return {
          decision: "BLOCKED_LOW_VALUE_UNSPECIFIED",
          allowed: false,
          fingerprint,
          autoPurchaseAllowed: false,
          reason: "Todo experimento GPU en Colab debe declarar hipótesis verificable, métrica objetivo y baseline de comparación."
        };
      }
      if (priority === PRIORITY_TIERS.P3_EXPLORATORY && summary.remainingPct < 40) {
        return {
          decision: "BLOCKED_PRIORITY_THROTTLE",
          allowed: false,
          fingerprint,
          autoPurchaseAllowed: false,
          reason: `Saldo restante ${summary.remainingPct}% (< 40%): se bloquean experimentos exploratorios P3 para proteger hitos P1/P2.`
        };
      }
    }

    // 4. Bloqueo de aceleradores de alto consumo (A100/H100/TPU) sin aprobación explícita
    if (accSpec.requiresHighTierApproval && request.explicitHighTierApproval !== true) {
      return {
        decision: "BLOCKED_HIGH_TIER_APPROVAL_REQUIRED",
        allowed: false,
        fingerprint,
        recommendedAccelerator: "COLAB_T4",
        autoPurchaseAllowed: false,
        reason: `El acelerador ${acceleratorId} (~${effectiveRate(acceleratorId)} CCU/h) requiere aprobación explícita de Alberto; use COLAB_T4 o COLAB_L4.`
      };
    }

    // 5. Acelerador permitido para el workstream
    if (!wsSpec.allowedAccelerators.includes(acceleratorId)) {
      return {
        decision: "BLOCKED_ACCELERATOR_NOT_ALLOWED_FOR_WORKSTREAM",
        allowed: false,
        fingerprint,
        recommendedAccelerator: wsSpec.defaultComputeTarget,
        autoPurchaseAllowed: false,
        reason: `${acceleratorId} no está permitido para ${workstream}; permitidos: ${wsSpec.allowedAccelerators.join(", ")}.`
      };
    }

    const estimatedHours = Math.max(0, Number(request.estimatedHours ?? 0));
    const rate = effectiveRate(acceleratorId);
    const estimatedCcu = Number((estimatedHours * rate).toFixed(3));

    // 6. Checkpointing obligatorio en ejecuciones GPU significativas
    const requiresCheckpoint = isColabPaidGpu && (estimatedCcu > 0.5 || estimatedHours > 0.25);
    const hasCheckpoint =
      request.checkpointingEnabled === true &&
      (Number(request.checkpointIntervalMinutes ?? 0) > 0 && Number(request.checkpointIntervalMinutes) <= 15 ||
        Number(request.checkpointIntervalSteps ?? 0) > 0);
    if (requiresCheckpoint && !hasCheckpoint) {
      return {
        decision: "BLOCKED_CHECKPOINT_REQUIRED",
        allowed: false,
        fingerprint,
        estimatedCcu,
        autoPurchaseAllowed: false,
        reason: "Toda ejecución GPU > 0.5 CCU o > 15 min exige checkpointing habilitado (cada <= 15 min o por pasos) en almacenamiento persistente."
      };
    }

    // 7. Control estricto de presupuesto y reserva (NUNCA comprar unidades adicionales sin autorización)
    const wsUsage = summary.byWorkstream[workstream];
    const allowContingency = request.humanApprovedContingency === true;

    if (estimatedCcu > 0 && estimatedCcu > summary.remainingTotalCcu) {
      return {
        decision: "BLOCKED_BUDGET_EXCEEDED",
        allowed: false,
        fingerprint,
        estimatedCcu,
        remainingTotalCcu: summary.remainingTotalCcu,
        autoPurchaseAllowed: false,
        requiresHumanTopupApproval: true,
        reason: `Coste estimado (${estimatedCcu} CCU) supera el saldo disponible (${summary.remainingTotalCcu} CCU). Prohibido adquirir unidades adicionales sin autorización de Alberto.`
      };
    }

    if (estimatedCcu > 0 && estimatedCcu > summary.remainingOperationalCcu && !allowContingency) {
      return {
        decision: "BLOCKED_CONTINGENCY_RESERVE_LOCKED",
        allowed: false,
        fingerprint,
        estimatedCcu,
        remainingOperationalCcu: summary.remainingOperationalCcu,
        contingencyReserveCcu: summary.contingencyReserveCcu,
        autoPurchaseAllowed: false,
        reason: `El experimento entraría en la reserva de contingencia del 10 % (${summary.contingencyReserveCcu} CCU). Requiere aprobación humana explícita.`
      };
    }

    if (estimatedCcu > 0 && estimatedCcu > wsUsage.remainingCcu && !allowContingency) {
      return {
        decision: "BLOCKED_WORKSTREAM_BUDGET_EXCEEDED",
        allowed: false,
        fingerprint,
        estimatedCcu,
        workstreamRemainingCcu: wsUsage.remainingCcu,
        autoPurchaseAllowed: false,
        reason: `El experimento (${estimatedCcu} CCU) excede el cupo restante de ${workstream} (${wsUsage.remainingCcu} CCU).`
      };
    }

    // 8. Aviso honesto si la cuenta aún no ha sido verificada en vivo
    const accountWarning =
      isColabPaidGpu && state.account.verificationStatus !== "VERIFIED"
        ? "ACCOUNT_BALANCE_UNVERIFIED_USE_CAUTION"
        : null;

    return {
      decision: "APPROVED",
      allowed: true,
      fingerprint,
      workstream,
      accelerator: acceleratorId,
      rateCcuPerHour: rate,
      rateSource: typeof accSpec.verifiedCcuPerHour === "number" ? "verified_account" : "planning_estimate",
      estimatedHours,
      estimatedCcu,
      accountWarning,
      autoPurchaseAllowed: false
    };
  }

  return {
    filePath,
    autoPurchaseAllowed: false,

    getState() {
      return structuredClone(state);
    },

    summarizeUsage,
    evaluateExperimentRequest,

    /**
     * Registra la verificación real desde la cuenta Google Colab de Alberto.
     */
    async recordAccountVerification({
      availableCcu,
      renewalDate,
      verifiedRates = {},
      source = "colab_ui_verified_by_user"
    } = {}) {
      if (typeof availableCcu !== "number" || Number.isNaN(availableCcu) || availableCcu < 0) {
        throw new Error("availableCcu debe ser un número >= 0 verificado en Colab");
      }
      if (!renewalDate || Number.isNaN(Date.parse(String(renewalDate)))) {
        throw new Error("renewalDate debe ser una fecha ISO válida (ej. 2027-01-15)");
      }
      state.account.verifiedAvailableCcu = Number(availableCcu.toFixed(2));
      state.account.renewalDate = String(renewalDate);
      state.account.verificationStatus = "VERIFIED";
      state.account.verifiedAt = new Date(now()).toISOString();
      state.account.verificationSource = String(source);

      for (const [accId, rate] of Object.entries(verifiedRates)) {
        if (state.accelerators[accId] && typeof rate === "number" && rate >= 0) {
          state.accelerators[accId].verifiedCcuPerHour = Number(rate.toFixed(3));
        }
      }
      await save();
      return summarizeUsage();
    },

    /**
     * Registra y reserva presupuesto para un experimento que pase todas las guardas.
     */
    async registerExperiment(request = {}) {
      const evaluation = evaluateExperimentRequest(request);
      if (!evaluation.allowed) {
        return evaluation;
      }
      const nowIso = new Date(now()).toISOString();
      const record = {
        id: request.id ?? `exp-${randomUUID().slice(0, 8)}`,
        fingerprint: evaluation.fingerprint,
        workstream: request.workstream,
        taskType: request.taskType ?? "unspecified",
        priority: request.priority ?? PRIORITY_TIERS.P2_STANDARD,
        hypothesis: request.hypothesis ?? "",
        expectedGainMetric: request.expectedGainMetric ?? "",
        baselineRef: request.baselineRef ?? "",
        baseModel: request.baseModel ?? "",
        datasetSha256: request.datasetSha256 ?? "",
        accelerator: evaluation.accelerator,
        rateCcuPerHour: evaluation.rateCcuPerHour,
        estimatedHours: evaluation.estimatedHours,
        estimatedCcu: evaluation.estimatedCcu,
        actualCcuSpent: 0,
        checkpointingEnabled: Boolean(request.checkpointingEnabled),
        checkpointDir: request.checkpointDir ?? null,
        status: "approved",
        createdAt: nowIso,
        updatedAt: nowIso,
        notes: ""
      };
      state.experiments.push(record);
      await save();
      return {
        ...evaluation,
        experiment: structuredClone(record)
      };
    },

    async updateExperimentProgress(experimentId, { status, actualCcuSpent, notes, checkpointDir } = {}) {
      const exp = state.experiments.find((e) => e.id === experimentId);
      if (!exp) throw new Error(`Experimento no encontrado: ${experimentId}`);
      if (typeof actualCcuSpent === "number" && actualCcuSpent >= 0) {
        exp.actualCcuSpent = Number(actualCcuSpent.toFixed(3));
      }
      if (status) exp.status = status;
      if (typeof notes === "string") exp.notes = notes;
      if (checkpointDir) exp.checkpointDir = checkpointDir;
      exp.updatedAt = new Date(now()).toISOString();
      await save();
      return structuredClone(exp);
    }
  };
}
