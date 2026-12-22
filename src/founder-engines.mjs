import { listOllamaTags, OLLAMA_TAGS_TIMEOUT_MS } from "./ollama-client.mjs";
import {
  DAILY_BASELINE_ENGINE_ID,
  DEFAULT_ENGINE_REGISTRY,
  EXPERIMENTAL_QLORA_ENGINE_ID,
  HARDWARE_PROFILES,
  assertExperimentalRemainsGated,
  getEngineSpec,
  isEngineCompatibleWithHardware,
  listEngines
} from "./master/dynamic-engine-registry.mjs";

export const FOUNDER_HARDWARE_PROFILE = "rtx_5060_8gb";
export const OLLAMA_STATUS = Object.freeze({
  AVAILABLE: "AVAILABLE",
  UNAVAILABLE: "UNAVAILABLE"
});

function utcNow(now) {
  const value = typeof now === "function" ? now() : now;
  const date = value instanceof Date ? value : new Date(value ?? Date.now());
  return date.toISOString();
}

function modelNames(entry) {
  return [entry?.name, entry?.model].filter((value) => typeof value === "string" && value.trim());
}

function normalizeInstalledModel(entry) {
  if (!entry || typeof entry !== "object") return null;
  const names = modelNames(entry);
  const name = names[0] ?? null;
  if (!name) return null;
  const size = Number(entry.size);
  return {
    name,
    size_bytes: Number.isFinite(size) && size >= 0 ? size : null,
    modified_at: typeof entry.modified_at === "string" ? entry.modified_at : null,
    digest: typeof entry.digest === "string" ? entry.digest : null
  };
}

function findInstalled(installed, engineId) {
  return installed.find((model) => model.name === engineId) ?? null;
}

function engineObservation(engine, installed, ollamaStatus) {
  const match = ollamaStatus === OLLAMA_STATUS.AVAILABLE ? findInstalled(installed, engine.engine_id) : null;
  const peak = Number(engine.metrics?.peak_vram_gb ?? engine.hardware_profile?.peak_vram_gb ?? 0);
  return {
    engine_id: engine.engine_id,
    family: engine.family,
    status: engine.status,
    daily_model: engine.daily_model === true,
    promotion_eligible: engine.promotion_eligible === true,
    founder_gate_status: engine.founder_gate_status ?? null,
    peak_vram_gb: peak,
    rtx_5060_compatible: isEngineCompatibleWithHardware(engine, FOUNDER_HARDWARE_PROFILE),
    installed: Boolean(match),
    installed_size_bytes: match?.size_bytes ?? null,
    installed_modified_at: match?.modified_at ?? null
  };
}

function quarantineSnapshot() {
  const engine = getEngineSpec(EXPERIMENTAL_QLORA_ENGINE_ID);
  assertExperimentalRemainsGated(engine);
  return {
    engine_id: EXPERIMENTAL_QLORA_ENGINE_ID,
    status: "experimental",
    promotion_eligible: false,
    founder_gate_status: "REQUIRED",
    production_traffic: false,
    verdict: "NO-GO"
  };
}

/**
 * Observa Ollama en loopback y cruza el resultado con el registro dinámico.
 * Si Ollama no responde: ollama_status UNAVAILABLE y lista vacía. Nunca inventa modelos.
 */
export async function observeFounderEngines({
  fetchImpl = fetch,
  timeoutMs = OLLAMA_TAGS_TIMEOUT_MS,
  now = () => new Date(),
  registry = DEFAULT_ENGINE_REGISTRY
} = {}) {
  const observed_at = utcNow(now);
  const quarantine = quarantineSnapshot();
  let ollama_status = OLLAMA_STATUS.UNAVAILABLE;
  let installed_models = [];

  try {
    const raw = await listOllamaTags({ fetchImpl, timeoutMs });
    const normalized = raw.map(normalizeInstalledModel).filter(Boolean);
    ollama_status = OLLAMA_STATUS.AVAILABLE;
    installed_models = normalized.map((model) => {
      const engine = registry.find((entry) => entry.engine_id === model.name) ?? null;
      return {
        name: model.name,
        size_bytes: model.size_bytes,
        modified_at: model.modified_at,
        digest: model.digest,
        engine_id: engine?.engine_id ?? null,
        rtx_5060_compatible: engine
          ? isEngineCompatibleWithHardware(engine, FOUNDER_HARDWARE_PROFILE)
          : null
      };
    });
  } catch {
    ollama_status = OLLAMA_STATUS.UNAVAILABLE;
    installed_models = [];
  }

  const engines = listEngines(registry).map((engine) =>
    engineObservation(engine, installed_models, ollama_status)
  );
  const dailyInstalled = engines.find(
    (engine) => engine.engine_id === DAILY_BASELINE_ENGINE_ID && engine.installed === true
  );
  const active_engine =
    ollama_status === OLLAMA_STATUS.AVAILABLE && dailyInstalled ? DAILY_BASELINE_ENGINE_ID : null;

  return {
    ollama_status,
    observed_at,
    hardware_profile: FOUNDER_HARDWARE_PROFILE,
    vram_ceiling_gb: HARDWARE_PROFILES.rtx_5060_8gb.vramCeilingGb,
    active_engine,
    engines,
    installed_models,
    quarantine
  };
}

export function summarizeFounderEngines(observation) {
  return {
    ollama_status: observation.ollama_status,
    observed_at: observation.observed_at,
    active_engine: observation.active_engine,
    installed_count: observation.installed_models.length,
    hardware_profile: observation.hardware_profile,
    vram_ceiling_gb: observation.vram_ceiling_gb,
    quarantine: observation.quarantine
  };
}
