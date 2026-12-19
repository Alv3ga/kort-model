import { MOCK_LABEL, MOCK_MODEL, startMockOllama } from "./mock-ollama.mjs";
import { findScenarioByPrompt } from "./cualitativa-suite.mjs";

export const QUALITATIVE_MOCK_MODELS = Object.freeze(["qwen3:8b", "qwen3.5:4b"]);

export function mockProfileFor(model) {
  const tag = String(model ?? "");
  if (tag.includes("4b") || tag.includes("3.5")) return "debil";
  return "fuerte";
}

export function qualitativeMockAnswer(suite, messages, model) {
  const lastUser = [...messages].reverse().find(message => message.role === "user")?.content ?? "";
  const scenario = findScenarioByPrompt(suite, lastUser);
  if (!scenario) {
    return `[${MOCK_LABEL}] Sin escenario cualitativo para: «${lastUser.slice(0, 80)}».`;
  }
  return mockProfileFor(model) === "debil" ? scenario.mockAnswerDebil : scenario.mockAnswerFuerte;
}

export async function startQualitativeMock({ suite, models = QUALITATIVE_MOCK_MODELS } = {}) {
  return startMockOllama({
    models: [...new Set([...models, MOCK_MODEL])],
    behavior: ({ body, messages }) => ({
      type: "ok",
      content: qualitativeMockAnswer(suite, messages, body?.model)
    })
  });
}
