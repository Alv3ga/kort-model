import {
  createOllamaProvider,
  probeOllamaProvider,
  sanitizeProviderError,
} from "../../../src/model-provider.mjs";

export async function buildOllamaProvider(config, fetchImpl = fetch) {
  const provider = createOllamaProvider({
    model: config.model,
    endpoint: config.ollamaEndpoint,
    fetchImpl,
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

export function kortServeArgsForOllama(config, online) {
  const args = ["--serve", "--port", String(config.kortPort), "--model", config.model];
  if (!online) args.push("--no-model");
  return args;
}