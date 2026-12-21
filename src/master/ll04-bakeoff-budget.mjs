/**
 * Viabilidad técnica y estimación de presupuesto compartido para LL04-MISTRAL-BAKEOFF-01.
 * Esta fase permanece en 0 GPU, 0 API de pago, 0 CCU adicionales y 0 entrenamiento.
 * Las cifras de la siguiente fase son estimaciones, no gasto autorizado.
 */

import { LIFE_LAB_CCU_POLICY } from "./experiment-planner.mjs";
import { LL04_BAKEOFF_HOUSEHOLD_COUNT, LL04_BAKEOFF_HORIZON_DAYS } from "./ll04-bakeoff-contracts.mjs";
import { LL04_REFERENCE_ADAPTERS } from "./ll04-reference-adapters.mjs";

export const LL04_BAKEOFF_PHASE = "cpu_only_preflight";

export function estimateSharedBakeoffBudget({
  householdCount = LL04_BAKEOFF_HOUSEHOLD_COUNT,
  horizonDays = LL04_BAKEOFF_HORIZON_DAYS,
  informativeTransitions = householdCount * 9,
  adapterCount = LL04_REFERENCE_ADAPTERS.length
} = {}) {
  const liveTurnsIfAuthorized = informativeTransitions * adapterCount;
  return Object.freeze({
    phase: LL04_BAKEOFF_PHASE,
    this_phase: Object.freeze({
      gpu: 0,
      paid_api: 0,
      additional_ccu: 0,
      new_training: 0,
      weight_downloads: 0,
      live_inference: 0,
      local_cpu_contract_validation: true,
      authorized_spend_eur: 0,
      authorized_ccu: 0
    }),
    shared_budget_policy: Object.freeze({
      documented_global_ceiling_ccu: LIFE_LAB_CCU_POLICY.documentedGlobalCeilingCcu,
      verified_balance_share: LIFE_LAB_CCU_POLICY.verifiedBalanceShare,
      cpu_first: LIFE_LAB_CCU_POLICY.cpuFirst,
      publish_account_balance: false,
      consume_shared_ccu_in_this_phase: false,
      workstreams_not_charged: Object.freeze([
        "kort_training",
        "local_model_optimization",
        "kortia_engines_eval",
        "founder_eval"
      ])
    }),
    next_phase_estimate_not_authorized: Object.freeze({
      description:
        "Comparación live local, un modelo cada vez, keep_alive 0, sobre las mismas transiciones informativas. Requiere autorización Founder posterior.",
      adapters: adapterCount,
      informative_transitions: informativeTransitions,
      live_turns_if_authorized: liveTurnsIfAuthorized,
      recommended_target: "LOCAL_RTX_5060_OR_CPU",
      estimated_additional_ccu: 0,
      estimated_paid_api_eur: 0,
      estimated_new_training_ccu: 0,
      sequential_residency: true,
      notes: Object.freeze([
        "Qwen3.5:4B y Gemma3:4B ya figuran en el registro local; no se descargan pesos en el preflight.",
        "Mistral 5 Nano y Mistral 5 Flash no tienen tag Ollama verificado en este repo; cualquier pull o API queda bloqueado hasta autorización.",
        "Gemma3:4B está aprobado como especialista OCR; toolSupport=false en el registro, así que no se le presume paridad de herramientas.",
        "Finanzas y fiscalidad siguen en el oráculo determinista; no hay motor WealthOs embebido ni recálculo por LLM.",
        "Attempt 4 / E08-P2 permanece en cuarentena; NO-GO a nuevos entrenamientos."
      ])
    }),
    viability: Object.freeze({
      cpu_preflight: "VIABLE",
      real_model_comparison: "BLOCKED_UNTIL_AUTHORIZED_LOCAL_INFERENCE",
      mistral_5_nano: "CONTRACT_ONLY_WEIGHTS_AND_API_BLOCKED",
      mistral_5_flash: "CONTRACT_ONLY_WEIGHTS_AND_API_BLOCKED",
      gemma_reference: "DRY_RUN_READY_LOCAL_TAG_gemma3:4b",
      qwen_e08_p3: "DRY_RUN_READY_LOCAL_TAG_qwen3.5:4b",
      sealed_splits: "UNTOUCHED",
      attempt4_e08_p2: "QUARANTINE_NO_GO"
    })
  });
}
