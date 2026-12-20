/**
 * Perfiles de ejecución local universal de Kort (Fase 2 · Misión 3).
 * Garantiza que memoria, identidad y habilidades sean 100% independientes del hardware y motor de inferencia,
 * sin exigir ordenador remoto ni nube obligatoria.
 */
export const UNIVERSAL_HARDWARE_PROFILES = Object.freeze([
  Object.freeze({
    id: "windows-cpu-8gb",
    platform: "windows",
    ramGb: 8,
    vramGb: 0,
    accelerator: "cpu-only",
    inferenceEngine: "ollama-llamacpp-cpu",
    ollamaOptions: Object.freeze({ num_gpu: 0, num_ctx: 2048, num_predict: 220 }),
    recommendedModels: Object.freeze(["llama3.2:latest", "qwen3.5:1.5b-q4"]),
    maxConcurrentModels: 1,
    backgroundPolicy: "on_demand_unload_immediate",
    cloudRequired: false,
    notes: "Sin GPU dedicada y 8 GB RAM: usar modelos <= 2 GB Q4_K_M, descargar inmediatamente tras el turno y priorizar Tier 0 determinista."
  }),
  Object.freeze({
    id: "windows-igpu-16gb",
    platform: "windows",
    ramGb: 16,
    vramGb: 4,
    accelerator: "integrated-gpu-or-cpu",
    inferenceEngine: "ollama-llamacpp-vulkan-or-cpu",
    ollamaOptions: Object.freeze({ num_gpu: 20, num_ctx: 4096, num_predict: 320 }),
    recommendedModels: Object.freeze(["qwen3.5:4b", "gemma3:4b", "llama3.2:latest"]),
    maxConcurrentModels: 1,
    backgroundPolicy: "idle_unload_2m",
    cloudRequired: false,
    notes: "16 GB RAM con gráfica integrada: qwen3.5:4b (3.3 GB) viable con offload parcial o CPU; Tier 2 8B solo puntual."
  }),
  Object.freeze({
    id: "windows-dgpu-32gb-acer",
    platform: "windows",
    ramGb: 32,
    vramGb: 8,
    accelerator: "cuda-rtx-5060-8gb",
    inferenceEngine: "ollama-cuda",
    ollamaOptions: Object.freeze({ num_gpu: 99, num_ctx: 4096, num_predict: 500 }),
    recommendedModels: Object.freeze(["qwen3.5:4b", "qwen3:8b", "llava:latest"]),
    maxConcurrentModels: 1,
    backgroundPolicy: "idle_unload_5m_single_model_guard",
    cloudRequired: false,
    notes: "Hardware de referencia Acer RTX 5060 8 GB: qwen3.5:4b (~70 tok/s) diario, qwen3:8b (~47 tok/s) y llava bajo demanda sin concurrencia."
  }),
  Object.freeze({
    id: "android-pixel10-12gb",
    platform: "android",
    ramGb: 12,
    vramGb: 0,
    accelerator: "tensor-g5-npu-gpu-cpu",
    inferenceEngine: "litert-mediapipe-or-llamacpp-android",
    ollamaOptions: null,
    runtimeOptions: Object.freeze({ quantization: "INT4/Q4_K_M", maxContext: 2048, maxOutputTokens: 180 }),
    recommendedModels: Object.freeze(["gemma3-1b-int4", "qwen2.5-1.5b-q4_k_m", "llama3.2-1b-q4_k_m"]),
    maxConcurrentModels: 1,
    backgroundPolicy: "battery_thermal_gated_no_continuous_llm",
    batteryThermalGuard: Object.freeze({
      minBatteryPctForLlm: 20,
      pauseOnThermalThrottling: true,
      allowTier0DeterministicInBackground: true,
      continuousBackgroundLlmAllowed: false
    }),
    cloudRequired: false,
    notes: "Pixel 10 autónomo: memoria cifrada SQLite + eventos/proactividad Tier 0 en segundo plano con consumo mínimo; LLM 1B–3B INT4 solo interactivo con guarda térmica/batería; sync E2E opcional con Acer."
  })
]);

export function selectUniversalProfile({ platform = "windows", ramGb = 16, vramGb = 0 } = {}) {
  if (platform === "android") {
    return UNIVERSAL_HARDWARE_PROFILES.find((p) => p.id === "android-pixel10-12gb");
  }
  if (vramGb >= 8 && ramGb >= 24) {
    return UNIVERSAL_HARDWARE_PROFILES.find((p) => p.id === "windows-dgpu-32gb-acer");
  }
  if (ramGb >= 16) {
    return UNIVERSAL_HARDWARE_PROFILES.find((p) => p.id === "windows-igpu-16gb");
  }
  return UNIVERSAL_HARDWARE_PROFILES.find((p) => p.id === "windows-cpu-8gb");
}
