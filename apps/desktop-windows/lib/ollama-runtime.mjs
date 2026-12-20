import { importKort } from "./kort-runtime-resolver.mjs";
import { resolveKortHome } from "./kort-home.mjs";

const {
  createDailyOllamaProvider,
  probeOllamaProvider,
  sanitizeProviderError,
} = await importKort("src/model-provider.mjs");

export async function buildOllamaProvider(config, fetchImpl = fetch) {
  const provider = await createDailyOllamaProvider({
    requestedModel: config.model,
    endpoint: config.ollamaEndpoint,
    fetchImpl,
    router: true,
  });
  return provider;
}

/** Sondeo con degradación limpia si Ollama no responde. */
export async function probeOllamaOrOffline(config, fetchImpl = fetch) {
  try {
    const provider = await buildOllamaProvider(config, fetchImpl);
    const meta = await probeOllamaProvider(provider, fetchImpl);
    return { online: true, provider, meta, userMessage: null };
  } catch (error) {
    return {
      online: false,
      provider: null,
      meta: null,
      userMessage: `Modo sin modelo local: ${sanitizeProviderError(error.message)}`,
    };
  }
}

export function kortServeArgsForOllama(config, online, env = process.env) {
  const args = ["--serve", "--port", String(config.kortPort), "--model", config.model, "--home", resolveKortHome(env)];
  // El runtime diario usa qwen3.5:4b; qwen3:8b solo bajo demanda. KORT_MODEL_ROUTER=0 lo desactiva.
  if (!online) args.push("--no-model");
  if (String(env.KORT_DATA_MODE ?? "").trim() === "synthetic") args.push("--sintetico");
  return args;
}