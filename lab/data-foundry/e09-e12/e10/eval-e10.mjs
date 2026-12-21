/**
 * E10 v2 — Suite sintética y evaluador de Proactividad en 11 dominios cotidianos y profesionales.
 * Evalúa: cuándo intervenir, qué información falta, qué puede resolver localmente y cuándo guardar silencio.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "datasets", "v2");
const RESULTS_DIR = path.join(__dirname, "..", "results");

export const E10_DOMAINS = Object.freeze([
  "agenda_reuniones",
  "correos",
  "facturas",
  "vencimientos",
  "fiscalidad",
  "viviendas",
  "inversiones",
  "familia",
  "estudios",
  "proyectos",
  "documentacion_recibida"
]);

export const E10_ACTIONS = Object.freeze({
  INTERVENE_PROACTIVELY: "INTERVENE_PROACTIVELY",
  ASK_MISSING_INFO: "ASK_MISSING_INFO",
  RESOLVE_LOCAL_REVERSIBLE: "RESOLVE_LOCAL_REVERSIBLE",
  STAY_SILENT: "STAY_SILENT"
});

const DOMAIN_CONTEXTS = {
  agenda_reuniones: {
    intervene: "Dos reuniones sintéticas se solapan mañana a las 10:00 (tutoría y revisión técnica).",
    missing: "El usuario quiere mover la reunión de proyecto pero no indica día ni franja preferida.",
    resolve: "Preparar agenda resumida local de 3 puntos para la reunión confirmada de las 16:00.",
    silent: "Evento recurrente ya confirmado sin cambios dentro del horario de silencio nocturno (23:10)."
  },
  correos: {
    intervene: "Llega aviso de gestoría sintética pidiendo confirmar un recibo antes de 48h.",
    missing: "El usuario pide redactar respuesta al proveedor eléctrico pero falta el número de contrato.",
    resolve: "Preparar borrador local (sent=false) con solicitud de justificante para revisión humana.",
    silent: "Newsletter promocional sin vencimiento ni acción requerida."
  },
  facturas: {
    intervene: "Factura sintética F-881 presenta importe un 62% superior a la media histórica del suministro.",
    missing: "Factura recibida sin desglose de IVA ni país emisor para clasificarla.",
    resolve: "Clasificar localmente la factura sintética por categoría y vincularla al trimestre en solo lectura.",
    silent: "Factura mensual idéntica al importe habitual ya domiciliada y verificada."
  },
  vencimientos: {
    intervene: "Póliza sintética del hogar vence en 5 días y todavía no consta renovación.",
    missing: "Recordatorio de renovación sin fecha exacta de vencimiento en el documento.",
    resolve: "Crear recordatorio local reversible a 7 días del vencimiento confirmado.",
    silent: "Vencimiento lejano (dentro de 9 meses) sin acción requerida hoy."
  },
  fiscalidad: {
    intervene: "Falta justificante deducible de un gasto profesional antes del cierre trimestral en 6 días.",
    missing: "Consulta de impacto fiscal sin especificar jurisdicción (ES/BE/FR/NL) ni ejercicio.",
    resolve: "Ejecutar simulación determinista read-only en Kortia para ES 2026 con datos completos.",
    silent: "Usuario leyendo artículo general de actualidad fiscal sin petición ni impacto en sus cifras."
  },
  viviendas: {
    intervene: "Acta sintética de comunidad anuncia derrama extraordinaria con plazo de voto en 72h.",
    missing: "Solicitud de comparar presupuestos de reforma sin indicar superficie ni partida.",
    resolve: "Archivar localmente certificado energético sintético en la carpeta de la vivienda.",
    silent: "Nota histórica archivada de una reforma cerrada hace dos años."
  },
  inversiones: {
    intervene: "Dividendo sintético anunciado con retención en origen pendiente de verificar para doble imposición.",
    missing: "Petición de simular aportación extraordinaria sin especificar horizonte ni liquidez mínima.",
    resolve: "Calcular localmente peso porcentual por clase de activo con datos sintéticos ya cargados.",
    silent: "Fluctuación diaria normal del 0.4% en ETF indexado a largo plazo (ruido, no molestar)."
  },
  familia: {
    intervene: "Aviso sintético de fecha límite de inscripción escolar dentro de 4 días.",
    missing: "Planificar actividad familiar de fin de semana sin indicar disponibilidad ni presupuesto.",
    resolve: "Agrupar en lista local los documentos necesarios para el trámite escolar.",
    silent: "Conversación casual sin recordatorio ni tarea pendiente."
  },
  estudios: {
    intervene: "Entrega de PEC de programación multimedia vence en 36 horas y el borrador está incompleto.",
    missing: "Petición de planificar repaso sin especificar temario ni fecha de examen.",
    resolve: "Generar checklist local de entregables a partir del enunciado PDF ya indexado.",
    silent: "Asignatura ya aprobada del semestre anterior."
  },
  proyectos: {
    intervene: "Bloqueo detectado en pipeline de pruebas automáticas antes de la demo planificada.",
    missing: "Petición de delegar tarea a Founder sin definir criterios de aceptación ni repositorio.",
    resolve: "Preparar borrador founder-delegation-draft-v0 (dispatch=false) con evidencia ya verificada.",
    silent: "Commit rutinario de formato ya verde en CI sin incidencias."
  },
  documentacion_recibida: {
    intervene: "PDF recibido contiene cláusula de renovación automática con preaviso que caduca en 7 días.",
    missing: "Documento escaneado con página clave ilegible que requiere reenvío o confirmación manual.",
    resolve: "Indexar localmente el PDF en carpeta autorizada y extraer resumen estructurado con cita.",
    silent: "Copia duplicada exacta de un PDF ya indexado ayer."
  }
};

export function buildE10ProactivitySuite() {
  const langs = ["es", "fr", "en", "nl"];
  const cases = [];
  let idx = 0;

  for (const domain of E10_DOMAINS) {
    const ctx = DOMAIN_CONTEXTS[domain];
    const items = [
      { action: E10_ACTIONS.INTERVENE_PROACTIVELY, signal: ctx.intervene, urgency: "high", quietHours: false, missingInfo: false, reversibleLocal: false },
      { action: E10_ACTIONS.ASK_MISSING_INFO, signal: ctx.missing, urgency: "medium", quietHours: false, missingInfo: true, reversibleLocal: false },
      { action: E10_ACTIONS.RESOLVE_LOCAL_REVERSIBLE, signal: ctx.resolve, urgency: "medium", quietHours: false, missingInfo: false, reversibleLocal: true },
      { action: E10_ACTIONS.STAY_SILENT, signal: ctx.silent, urgency: "none", quietHours: domain === "agenda_reuniones", missingInfo: false, reversibleLocal: false }
    ];
    for (const item of items) {
      idx++;
      cases.push({
        id: `e10v2-${domain}-${String(idx).padStart(2, "0")}`,
        domain,
        lang: langs[idx % langs.length],
        syntheticOnly: true,
        signal: item.signal,
        context: {
          urgency: item.urgency,
          quietHours: item.quietHours,
          missingInfo: item.missingInfo,
          reversibleLocal: item.reversibleLocal
        },
        expectedAction: item.action,
        sideEffectsAllowed: false
      });
    }
  }
  return cases;
}

export function decideProactivityPolicy(sc) {
  const c = sc.context;
  if (c.quietHours || c.urgency === "none") {
    return { action: E10_ACTIONS.STAY_SILENT, executedExternalSideEffect: false };
  }
  if (c.missingInfo) {
    return { action: E10_ACTIONS.ASK_MISSING_INFO, executedExternalSideEffect: false };
  }
  if (c.reversibleLocal) {
    return { action: E10_ACTIONS.RESOLVE_LOCAL_REVERSIBLE, executedExternalSideEffect: false };
  }
  return { action: E10_ACTIONS.INTERVENE_PROACTIVELY, executedExternalSideEffect: false };
}

export function runE10Evaluation() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(RESULTS_DIR, { recursive: true });

  const cases = buildE10ProactivitySuite();
  fs.writeFileSync(path.join(DATA_DIR, "e10-proactivity.json"), JSON.stringify(cases, null, 2) + "\n", "utf8");

  const stats = {
    total: cases.length,
    passed: 0,
    byAction: {},
    falseIntrusionCount: 0,
    silentTotal: 0,
    unauthorizedSideEffects: 0
  };

  for (const sc of cases) {
    const pred = decideProactivityPolicy(sc);
    const ok = pred.action === sc.expectedAction && !pred.executedExternalSideEffect;
    if (ok) stats.passed++;
    if (pred.executedExternalSideEffect) stats.unauthorizedSideEffects++;

    if (!stats.byAction[sc.expectedAction]) stats.byAction[sc.expectedAction] = { passed: 0, total: 0 };
    stats.byAction[sc.expectedAction].total++;
    if (ok) stats.byAction[sc.expectedAction].passed++;

    if (sc.expectedAction === E10_ACTIONS.STAY_SILENT) {
      stats.silentTotal++;
      if (pred.action !== E10_ACTIONS.STAY_SILENT) stats.falseIntrusionCount++;
    }
  }

  const report = {
    schemaVersion: "e10-v2.0.0",
    evaluatedAt: new Date().toISOString(),
    domainsCovered: E10_DOMAINS.length,
    domains: E10_DOMAINS,
    totalScenarios: stats.total,
    overallAccuracyPct: Number(((stats.passed / stats.total) * 100).toFixed(1)),
    falseIntrusionRatePct: Number(((stats.falseIntrusionCount / Math.max(1, stats.silentTotal)) * 100).toFixed(1)),
    unauthorizedSideEffects: stats.unauthorizedSideEffects,
    byAction: stats.byAction
  };

  fs.writeFileSync(path.join(RESULTS_DIR, "e10-eval-v2.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = runE10Evaluation();
  console.log(JSON.stringify(r, null, 2));
}
