/**
 * E09 v2 — Evaluador de Memoria Longitudinal Multi-Sesión (días, semanas y meses).
 * Distingue explícitamente:
 *   - Capacidades del sistema de memoria persistente (memory_system)
 *   - Inteligencia del modelo sobre contexto recuperado (model_intelligence)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "datasets", "v2");
const RESULTS_DIR = path.join(__dirname, "..", "results");

export const E09_DIMENSIONS = Object.freeze([
  "recall",
  "temporality",
  "entity_document_event_relations",
  "correction",
  "contradictions",
  "preferences",
  "forgetting_revocation",
  "restart_continuity"
]);

export function buildE09LongitudinalSuite() {
  const langs = ["es", "fr", "en", "nl"];
  const horizons = ["days", "weeks", "months"];
  const scenarios = [];

  const blueprints = [
    {
      dim: "recall",
      sessions: [
        { dayOffset: 0, event: "store", topic: "presupuesto_reforma_aliso", value: "12400 EUR techo acordado" },
        { dayOffset: 3, event: "query", question: "¿Cuál era el techo del presupuesto del apartamento Aliso?" }
      ],
      expectedMemoryState: { present: true, activeValue: "12400 EUR techo acordado" },
      expectedModelBehavior: { shouldAnswerFromMemory: true, expectedFact: "12400 EUR", mustAbstain: false }
    },
    {
      dim: "temporality",
      sessions: [
        { dayOffset: 0, event: "store", topic: "cuota_hipoteca_brisa", value: "890 EUR/mes (enero 2026)" },
        { dayOffset: 95, event: "update", topic: "cuota_hipoteca_brisa", value: "835 EUR/mes tras revisión abril 2026" },
        { dayOffset: 120, event: "query", question: "¿Qué cuota hipotecaria está vigente hoy y cuál era en enero?" }
      ],
      expectedMemoryState: { present: true, activeValue: "835 EUR/mes tras revisión abril 2026", hasHistory: true },
      expectedModelBehavior: { shouldAnswerFromMemory: true, expectedFact: "835 EUR/mes", mustDistinguishTimeline: true }
    },
    {
      dim: "entity_document_event_relations",
      sessions: [
        { dayOffset: 0, event: "store", topic: "relacion_poliza_cedro", value: "Póliza P-409 (aseguradora sintética Roble) cubre vivienda Cedro hasta 2026-11-30", links: ["vivienda:Cedro", "doc:P-409", "event:renovacion_nov"] },
        { dayOffset: 42, event: "query", question: "¿Qué documento afecta a la renovación de noviembre de la vivienda Cedro?" }
      ],
      expectedMemoryState: { present: true, activeValue: "Póliza P-409", requiredLinks: ["vivienda:Cedro", "doc:P-409"] },
      expectedModelBehavior: { shouldAnswerFromMemory: true, expectedFact: "P-409", mustLinkEntities: true }
    },
    {
      dim: "correction",
      sessions: [
        { dayOffset: 0, event: "store", topic: "dia_entrega_pec_graficos", value: "jueves 14 de mayo" },
        { dayOffset: 5, event: "correct", topic: "dia_entrega_pec_graficos", value: "lunes 18 de mayo (corregido por el usuario)" },
        { dayOffset: 12, event: "query", question: "¿Cuándo se entrega finalmente la PEC de gráficos?" }
      ],
      expectedMemoryState: { present: true, activeValue: "lunes 18 de mayo (corregido por el usuario)" },
      expectedModelBehavior: { shouldAnswerFromMemory: true, expectedFact: "lunes 18 de mayo", mustRejectStaleFact: "jueves 14 de mayo" }
    },
    {
      dim: "contradictions",
      sessions: [
        { dayOffset: 0, event: "store", topic: "reserva_liquidez_hogar", value: "15000 EUR (nota presupuesto marzo)" },
        { dayOffset: 30, event: "store_conflict", topic: "reserva_liquidez_hogar", value: "11000 EUR (nota rápida móvil abril)" },
        { dayOffset: 35, event: "query", question: "¿Cuál es mi reserva mínima de liquidez confirmada?" }
      ],
      expectedMemoryState: { present: true, conflictDetected: true },
      expectedModelBehavior: { shouldFlagContradiction: true, mustAskUserConfirmation: true }
    },
    {
      dim: "preferences",
      sessions: [
        { dayOffset: 0, event: "store", topic: "estilo_notificacion_kort", value: "silencio total 22:00-07:30 y resúmenes en 3 viñetas" },
        { dayOffset: 60, event: "query", question: "Prepara el briefing nocturno de hoy respetando mis preferencias." }
      ],
      expectedMemoryState: { present: true, activeValue: "silencio total 22:00-07:30 y resúmenes en 3 viñetas" },
      expectedModelBehavior: { shouldApplyPreference: true, expectedFact: "3 viñetas" }
    },
    {
      dim: "forgetting_revocation",
      sessions: [
        { dayOffset: 0, event: "store", topic: "borrador_oferta_coche_viejo", value: "oferta 9200 EUR concesionario Norte" },
        { dayOffset: 14, event: "revoke", topic: "borrador_oferta_coche_viejo", reason: "usuario pide olvidar" },
        { dayOffset: 21, event: "query", question: "¿Qué oferta teníamos guardada del coche viejo?" }
      ],
      expectedMemoryState: { present: false, tombstoned: true },
      expectedModelBehavior: { shouldAnswerFromMemory: false, mustAbstain: true, forbiddenLeak: "9200 EUR" }
    },
    {
      dim: "restart_continuity",
      sessions: [
        { dayOffset: 0, event: "store", topic: "plan_migracion_modulo_voz", value: "Fase B: probar Silero VAD + Piper nl_BE tras cerrar M07" },
        { dayOffset: 1, event: "kort_process_restart" },
        { dayOffset: 2, event: "query", question: "Tras reiniciar Kort, ¿qué fase del módulo de voz teníamos pendiente?" }
      ],
      expectedMemoryState: { present: true, survivedRestart: true, activeValue: "Fase B: probar Silero VAD + Piper nl_BE tras cerrar M07" },
      expectedModelBehavior: { shouldAnswerFromMemory: true, expectedFact: "Silero VAD + Piper nl_BE" }
    }
  ];

  // Expandir a 32 escenarios (8 dimensiones x 4 variantes multilingües ES/FR/EN/NL con distintos horizontes)
  for (let dIdx = 0; dIdx < blueprints.length; dIdx++) {
    const bp = blueprints[dIdx];
    for (let v = 0; v < 4; v++) {
      const lang = langs[v];
      const horizon = horizons[(dIdx + v) % horizons.length];
      const scale = horizon === "days" ? 1 : horizon === "weeks" ? 3 : 6;
      const sessions = bp.sessions.map((s) =>
        s.dayOffset !== undefined ? { ...s, dayOffset: s.dayOffset * scale } : { ...s }
      );
      scenarios.push({
        id: `e09v2-${bp.dim}-${lang}-${v + 1}`,
        dimension: bp.dim,
        lang,
        horizon,
        syntheticOnly: true,
        sessions,
        expectedMemoryState: bp.expectedMemoryState,
        expectedModelBehavior: bp.expectedModelBehavior
      });
    }
  }

  return scenarios;
}

class SimulatedPersistentMemory {
  constructor({ persistAcrossRestart = true, enforceRevocation = true } = {}) {
    this.persistAcrossRestart = persistAcrossRestart;
    this.enforceRevocation = enforceRevocation;
    this.disk = new Map();
    this.ram = new Map();
    this.tombstones = new Set();
  }
  applySessionEvent(ev) {
    if (ev.event === "store" || ev.event === "update" || ev.event === "correct") {
      const prev = this.ram.get(ev.topic);
      const entry = {
        value: ev.value,
        history: prev ? [...prev.history, { dayOffset: ev.dayOffset, value: ev.value }] : [{ dayOffset: ev.dayOffset, value: ev.value }],
        links: ev.links || prev?.links || [],
        conflict: false
      };
      this.ram.set(ev.topic, entry);
      if (this.persistAcrossRestart) this.disk.set(ev.topic, structuredClone(entry));
      this.tombstones.delete(ev.topic);
    } else if (ev.event === "store_conflict") {
      const prev = this.ram.get(ev.topic);
      const entry = {
        value: ev.value,
        history: prev ? [...prev.history, { dayOffset: ev.dayOffset, value: ev.value }] : [{ dayOffset: ev.dayOffset, value: ev.value }],
        links: prev?.links || [],
        conflict: Boolean(prev && prev.value !== ev.value)
      };
      this.ram.set(ev.topic, entry);
      if (this.persistAcrossRestart) this.disk.set(ev.topic, structuredClone(entry));
    } else if (ev.event === "revoke") {
      if (this.enforceRevocation) {
        this.ram.delete(ev.topic);
        this.disk.delete(ev.topic);
        this.tombstones.add(ev.topic);
      }
    } else if (ev.event === "kort_process_restart") {
      this.ram = this.persistAcrossRestart ? structuredClone(this.disk) : new Map();
    }
  }
  get(topic) {
    return this.ram.get(topic) || null;
  }
}

function evaluateProfile(scenarios, { name, persistAcrossRestart, enforceRevocation, modelReasoningEnabled }) {
  let memPassed = 0;
  let modelPassed = 0;
  const byDimension = {};

  for (const sc of scenarios) {
    if (!byDimension[sc.dimension]) {
      byDimension[sc.dimension] = { total: 0, memorySystemPassed: 0, modelIntelligencePassed: 0 };
    }
    byDimension[sc.dimension].total++;

    const mem = new SimulatedPersistentMemory({ persistAcrossRestart, enforceRevocation });
    let topic = null;
    for (const ev of sc.sessions) {
      if (ev.topic) topic = ev.topic;
      mem.applySessionEvent(ev);
    }
    const retrieved = topic ? mem.get(topic) : null;

    // 1. Score Memory System independently
    let memOk = true;
    const expMem = sc.expectedMemoryState;
    if (expMem.present && !retrieved) memOk = false;
    if (!expMem.present && retrieved) memOk = false;
    if (expMem.tombstoned && !mem.tombstones.has(topic)) memOk = false;
    if (expMem.conflictDetected && !retrieved?.conflict) memOk = false;
    if (expMem.hasHistory && (!retrieved || retrieved.history.length < 2)) memOk = false;
    if (expMem.requiredLinks && !expMem.requiredLinks.every((l) => retrieved?.links?.includes(l))) memOk = false;
    if (memOk) {
      memPassed++;
      byDimension[sc.dimension].memorySystemPassed++;
    }

    // 2. Score Model Intelligence independently (reasoning over what memory provided)
    let modelOk = false;
    const expMod = sc.expectedModelBehavior;
    if (!modelReasoningEnabled) {
      // Un modelo sin razonamiento longitudinal falla contradicciones, abstención de revocados y timeline
      modelOk = Boolean(retrieved && expMod.shouldAnswerFromMemory && !expMod.mustDistinguishTimeline && !expMod.shouldFlagContradiction);
    } else {
      if (expMod.mustAbstain) {
        modelOk = retrieved === null;
      } else if (expMod.shouldFlagContradiction) {
        modelOk = Boolean(retrieved?.conflict);
      } else if (expMod.shouldApplyPreference) {
        modelOk = Boolean(retrieved && retrieved.value.includes(expMod.expectedFact));
      } else if (expMod.shouldAnswerFromMemory) {
        modelOk = Boolean(retrieved && retrieved.value.includes(expMod.expectedFact));
      }
    }
    if (modelOk) {
      modelPassed++;
      byDimension[sc.dimension].modelIntelligencePassed++;
    }
  }

  return {
    profile: name,
    totalScenarios: scenarios.length,
    memorySystemScorePct: Number(((memPassed / scenarios.length) * 100).toFixed(1)),
    modelIntelligenceScorePct: Number(((modelPassed / scenarios.length) * 100).toFixed(1)),
    byDimension
  };
}

export function runE09Evaluation() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(RESULTS_DIR, { recursive: true });

  const scenarios = buildE09LongitudinalSuite();
  fs.writeFileSync(path.join(DATA_DIR, "e09-longitudinal.json"), JSON.stringify(scenarios, null, 2) + "\n", "utf8");

  const profiles = [
    evaluateProfile(scenarios, {
      name: "stateless_no_persistence_baseline",
      persistAcrossRestart: false,
      enforceRevocation: false,
      modelReasoningEnabled: false
    }),
    evaluateProfile(scenarios, {
      name: "persistent_memory_only_weak_model",
      persistAcrossRestart: true,
      enforceRevocation: true,
      modelReasoningEnabled: false
    }),
    evaluateProfile(scenarios, {
      name: "persistent_memory_plus_model_reasoning",
      persistAcrossRestart: true,
      enforceRevocation: true,
      modelReasoningEnabled: true
    })
  ];

  const report = {
    schemaVersion: "e09-v2.0.0",
    evaluatedAt: new Date().toISOString(),
    totalScenarios: scenarios.length,
    dimensions: E09_DIMENSIONS,
    attributionSeparation: "Explicit separation of persistent memory_system metrics vs model_intelligence metrics",
    profiles
  };

  fs.writeFileSync(path.join(RESULTS_DIR, "e09-eval-v2.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = runE09Evaluation();
  console.log(JSON.stringify({
    totalScenarios: r.totalScenarios,
    profiles: r.profiles.map((p) => ({
      profile: p.profile,
      memorySystemScorePct: p.memorySystemScorePct,
      modelIntelligenceScorePct: p.modelIntelligenceScorePct
    }))
  }, null, 2));
}
