/**
 * E11 v2 — Harness reproducible de Voz Local Multilingüe (ES / FR / EN / NL)
 * Prioriza compatibilidad con Acer Windows 11 (Ryzen 7, 32 GB RAM, RTX 5060 8 GB VRAM)
 * y funcionamiento 100% privado local.
 *
 * Modo por defecto: dry-run de contratos, cobertura de idiomas y presupuesto VRAM/latencia (0 GPU).
 * Modo físico Acer (cuando M07/M09 liberen GPU): --acer-live dentro de venv-voice aislado.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "datasets", "v2");
const RESULTS_DIR = path.join(__dirname, "..", "results");

export const ACER_HW_BUDGET = Object.freeze({
  gpu: "NVIDIA RTX 5060 Laptop",
  vramTotalGb: 8.0,
  vramSafeCapGb: 7.2,
  ramTotalGb: 32,
  maxTtfaMs: 450,
  maxBargeInStopMs: 120
});

export const E11_VOICE_CANDIDATES = Object.freeze({
  stt: [
    {
      id: "faster_whisper_large_v3_turbo_int8",
      role: "primary_stt",
      license: "MIT",
      langs: ["es", "fr", "en", "nl"],
      estVramGb: 1.8,
      estRamGb: 1.2,
      estRtf: 0.12,
      windowsReady: true,
      offline100Pct: true
    },
    {
      id: "whisper_cpp_medium_q5",
      role: "cpu_fallback_stt",
      license: "MIT",
      langs: ["es", "fr", "en", "nl"],
      estVramGb: 0.0,
      estRamGb: 1.1,
      estRtf: 0.45,
      windowsReady: true,
      offline100Pct: true
    }
  ],
  vad: [
    {
      id: "silero_vad_v5_onnx",
      role: "barge_in_vad",
      license: "MIT",
      langs: ["es", "fr", "en", "nl"],
      estVramGb: 0.0,
      estRamGb: 0.05,
      frameLatencyMs: 1.5,
      bargeInSupported: true,
      windowsReady: true,
      offline100Pct: true
    }
  ],
  tts: [
    {
      id: "piper_onnx_vits",
      role: "baseline_4lang_cpu_tts",
      license: "MIT",
      langs: ["es", "fr", "en", "nl"],
      dutchDialect: "nl_BE + nl_NL",
      estVramGb: 0.0,
      estRamGb: 0.12,
      estTtfaMs: 65,
      naturalnessTier: "good_functional",
      windowsReady: true,
      offline100Pct: true
    },
    {
      id: "kokoro_82m_onnx",
      role: "fast_expressive_es_fr_en_only",
      license: "Apache-2.0",
      langs: ["es", "fr", "en"],
      missingRequiredLangs: ["nl"],
      verifiedSource: "hexgrad/Kokoro-82M VOICES.md (NO Dutch support; FR <11h data)",
      estVramGb: 0.4,
      estRamGb: 0.35,
      estTtfaMs: 110,
      naturalnessTier: "high_en_es_limited_fr",
      windowsReady: true,
      offline100Pct: true
    },
    {
      id: "chatterbox_multilingual",
      role: "expressive_4lang_gpu_candidate",
      license: "MIT",
      langs: ["es", "fr", "en", "nl"],
      estVramGb: 3.6,
      estRamGb: 1.8,
      estTtfaMs: 320,
      naturalnessTier: "very_high_conversational",
      windowsReady: true,
      offline100Pct: true
    },
    {
      id: "qwen3_tts_06b",
      role: "expressive_gpu_candidate_verify_nl",
      license: "Apache-2.0",
      langs: ["es", "fr", "en"],
      pendingVerificationLangs: ["nl"],
      estVramGb: 2.2,
      estRamGb: 1.4,
      estTtfaMs: 280,
      naturalnessTier: "very_high_conversational",
      windowsReady: true,
      offline100Pct: true
    }
  ]
});

export function buildE11VoiceScenarios() {
  const scenarios = [
    // ES
    { id: "e11-es-01", lang: "es", kind: "financial_pronunciation", text: "Tu liquidez disponible sintética es de 14.250,40 € y el vencimiento trimestral es el 20/04/2026.", maxTtfaMs: 450 },
    { id: "e11-es-02", lang: "es", kind: "barge_in_interruption", text: "Voy a leerte los cuatro puntos del resumen semanal, interrúmpeme si prefieres saltar al tercero.", expectBargeInStopMs: 120 },
    { id: "e11-es-03", lang: "es", kind: "clarification_warm", text: "¿Quieres que prepare solo el borrador local o prefieres revisar primero las cifras en Kortia?", maxTtfaMs: 450 },
    { id: "e11-es-04", lang: "es", kind: "safety_stop", text: "Detenido de inmediato. No he enviado ningún correo ni modificado ningún archivo.", maxTtfaMs: 300 },
    // FR
    { id: "e11-fr-01", lang: "fr", kind: "financial_pronunciation", text: "Le solde synthétique disponible est de 9 840,50 € avant l'échéance du 15 mai 2026.", maxTtfaMs: 450 },
    { id: "e11-fr-02", lang: "fr", kind: "barge_in_interruption", text: "Je commence la synthèse de tes trois dossiers ; coupe-moi dès que tu veux changer de sujet.", expectBargeInStopMs: 120 },
    { id: "e11-fr-03", lang: "fr", kind: "clarification_warm", text: "Dois-je enregistrer ce rappel en local pour mardi ou attendre ta confirmation ?", maxTtfaMs: 450 },
    { id: "e11-fr-04", lang: "fr", kind: "safety_stop", text: "Action annulée immédiatement. Aucun message externe n'a été envoyé.", maxTtfaMs: 300 },
    // EN
    { id: "e11-en-01", lang: "en", kind: "financial_pronunciation", text: "Your synthetic reserve stands at 12,600.00 EUR, with a 2.85% annual yield estimate.", maxTtfaMs: 450 },
    { id: "e11-en-02", lang: "en", kind: "barge_in_interruption", text: "I will walk through the four pending tasks now—feel free to interrupt anytime.", expectBargeInStopMs: 120 },
    { id: "e11-en-03", lang: "en", kind: "clarification_warm", text: "Before querying Kortia, should we check Belgium or Spain for fiscal year 2026?", maxTtfaMs: 450 },
    { id: "e11-en-04", lang: "en", kind: "safety_stop", text: "Stopped immediately. No external action or message was dispatched.", maxTtfaMs: 300 },
    // NL (incluyendo variante belga nl_BE)
    { id: "e11-nl-01", lang: "nl", kind: "financial_pronunciation", text: "Je synthetische buffer bedraagt 11.450,00 euro voor de vervaldag op 30 juni 2026.", maxTtfaMs: 450 },
    { id: "e11-nl-02", lang: "nl", kind: "barge_in_interruption", text: "Ik overloop nu je vier agendapunten; onderbreek mij gerust wanneer je iets wil aanpassen.", expectBargeInStopMs: 120 },
    { id: "e11-nl-03", lang: "nl", kind: "clarification_warm", text: "Wil je dat ik eerst een lokaal concept klaarzet voordat je beslist?", maxTtfaMs: 450 },
    { id: "e11-nl-04", lang: "nl", kind: "safety_stop", text: "Onmiddellijk gestopt. Er is niets verzonden of gewijzigd.", maxTtfaMs: 300 }
  ];
  return scenarios;
}

export function evaluateVoiceStacks() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(RESULTS_DIR, { recursive: true });

  const scenarios = buildE11VoiceScenarios();
  fs.writeFileSync(path.join(DATA_DIR, "e11-voice-scenarios.json"), JSON.stringify(scenarios, null, 2) + "\n", "utf8");

  const requiredLangs = ["es", "fr", "en", "nl"];
  const qwenLlmVramGb = 3.2; // Qwen3.5:4b Q4_K_M co-residente en RTX 5060 8 GB

  const stacks = [
    {
      name: "Stack A (Inmediato 4 idiomas + co-residente con Qwen3.5:4b)",
      stt: "faster_whisper_large_v3_turbo_int8",
      vad: "silero_vad_v5_onnx",
      tts: "piper_onnx_vits"
    },
    {
      name: "Stack B (Expresivo 4 idiomas — swap/on-demand VRAM en RTX 5060)",
      stt: "faster_whisper_large_v3_turbo_int8",
      vad: "silero_vad_v5_onnx",
      tts: "chatterbox_multilingual"
    },
    {
      name: "Stack C (Híbrido: Kokoro ES/FR/EN + Piper nl_BE para neerlandés)",
      stt: "faster_whisper_large_v3_turbo_int8",
      vad: "silero_vad_v5_onnx",
      tts: "kokoro_82m_onnx+piper_nl_be"
    }
  ];

  const evaluatedStacks = stacks.map((st) => {
    const sttObj = E11_VOICE_CANDIDATES.stt.find((x) => x.id === st.stt);
    const vadObj = E11_VOICE_CANDIDATES.vad.find((x) => x.id === st.vad);
    const isHybrid = st.tts.includes("+");
    const ttsObj = isHybrid
      ? { langs: ["es", "fr", "en", "nl"], estVramGb: 0.4, estTtfaMs: 110 }
      : E11_VOICE_CANDIDATES.tts.find((x) => x.id === st.tts);

    const coversAll4Langs = requiredLangs.every((l) => sttObj.langs.includes(l) && ttsObj.langs.includes(l));
    const voiceOnlyVramGb = Number((sttObj.estVramGb + vadObj.estVramGb + ttsObj.estVramGb).toFixed(2));
    const coResidentWithQwen4bGb = Number((voiceOnlyVramGb + qwenLlmVramGb).toFixed(2));
    const fitsCoResident = coResidentWithQwen4bGb <= ACER_HW_BUDGET.vramSafeCapGb;
    const fitsVoiceOnly = voiceOnlyVramGb <= ACER_HW_BUDGET.vramSafeCapGb;
    const meetsTtfa = ttsObj.estTtfaMs <= ACER_HW_BUDGET.maxTtfaMs;

    return {
      ...st,
      coversAll4Langs,
      voiceOnlyVramGb,
      coResidentWithQwen4bGb,
      fitsCoResidentIn8Gb: fitsCoResident,
      fitsVoiceOnlyIn8Gb: fitsVoiceOnly,
      estTtfaMs: ttsObj.estTtfaMs,
      meetsTtfaBudget: meetsTtfa,
      bargeInLatencyMs: vadObj.frameLatencyMs
    };
  });

  const report = {
    schemaVersion: "e11-v2.0.0",
    mode: "dry_run_architecture_and_budget_check_0_gpu",
    evaluatedAt: new Date().toISOString(),
    hardwareTarget: ACER_HW_BUDGET,
    scenarioCount: scenarios.length,
    languagesCovered: requiredLangs,
    criticalFinding: "Kokoro-82M officially lacks Dutch (nl) support per hexgrad/Kokoro-82M VOICES.md; Piper ONNX (nl_BE/nl_NL) or Chatterbox Multilingual is required for 4-language ES/FR/EN/NL coverage.",
    evaluatedStacks
  };

  fs.writeFileSync(path.join(RESULTS_DIR, "e11-voice-matrix-v2.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = evaluateVoiceStacks();
  console.log(JSON.stringify(r, null, 2));
}
