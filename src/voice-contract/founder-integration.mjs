import { answerExperienceQuestion, experienceQuestionFromIntent } from "../founder-experience.mjs";
import { resolvePersonalIntent, applyResolvedIntent } from "../personal-assistant/desktop-bridge/nl-resolver.mjs";
import { createProactivityEngine } from "../personal-assistant/proactivity/engine.mjs";

/**
 * Enruta una transcripción de voz al núcleo Founder o al cambio de modo del asistente personal.
 */
export function routeVoiceTranscript(transcript, status, options = {}) {
  const text = transcript.trim();
  const personal = resolvePersonalIntent(text);
  if (personal.intent === "set_mode" && personal.mode) {
    const engine =
      options.engine
      ?? createProactivityEngine({ mode: options.defaultMode ?? "available" });
    const effect = applyResolvedIntent(engine, personal);
    return {
      kind: "operating_mode",
      mode: engine.getMode(),
      requiresHumanAuthorization: personal.requiresHumanAuth === true,
      text: effect.message
    };
  }
  if (personal.requiresHumanAuth && personal.intent !== "unknown") {
    return {
      kind: "external_action_pending",
      intent: personal.intent,
      requiresHumanAuthorization: true,
      text: "Acción con efecto externo; requiere confirmación humana antes de ejecutar."
    };
  }

  const intents = [
    ["experience-projects", /c[oó]mo van mis proyectos/i],
    ["experience-blocked", /qu[eé] est[aá] bloqueado/i],
    ["experience-authorization", /necesita mi autorizaci[oó]n/i],
    ["experience-changes", /ha cambiado desde ayer/i],
    ["experience-recommend", /recomiendas hacer ahora/i]
  ];
  for (const [intentKind, pattern] of intents) {
    if (!pattern.test(text)) continue;
    const q = experienceQuestionFromIntent(intentKind);
    if (!q) continue;
    const answer = answerExperienceQuestion(q, status, options);
    return {
      kind: "founder_experience",
      questionId: answer.questionId,
      abstain: answer.abstain,
      requiresHumanAuthorization: answer.requiresHumanAuthorization === true,
      text: answer.text,
      delegationDraft: answer.delegationDraft
    };
  }

  return {
    kind: "unknown",
    requiresHumanAuthorization: false,
    text: "No se reconoció una consulta de voz soportada en este contrato v0."
  };
}