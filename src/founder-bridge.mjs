import { loadFounderStatus, observationFreshness } from "./founder-status.mjs";
import {
  ACK_STATE,
  PROJECT_LIFECYCLE,
  REGISTRY_STATE_CODE,
  legacyTitleToAck,
  lifecycleFromEntry,
  pendingAcksFromStatus
} from "./founder-structured.mjs";

/** @deprecated Usar PROJECT_LIFECYCLE — alias de compatibilidad */
export const PROJECT_STATE = {
  AUSENTE: PROJECT_LIFECYCLE.AUSENTE,
  DESACTUALIZADO: PROJECT_LIFECYCLE.DESACTUALIZADO,
  EN_CURSO: PROJECT_LIFECYCLE.EN_CURSO,
  TERMINADO: PROJECT_LIFECYCLE.TERMINADO,
  SIN_TRABAJO_AUTORIZADO: PROJECT_LIFECYCLE.SIN_TRABAJO_AUTORIZADO,
  ESPERANDO_AUTORIZACION: PROJECT_LIFECYCLE.ESPERANDO_AUTORIZACION
};

export const BLOCKER_KIND = {
  DATOS_AUSENTES: "datos_ausentes",
  DATOS_DESACTUALIZADOS: "datos_desactualizados",
  COMPUERTA_HUMANA: "compuerta_humana",
  ACUSE_PENDIENTE: "acuse_pendiente",
  ACUSE_EXPIRADO: "acuse_expirado",
  ESTADO_CORRUPTO: "estado_corrupto",
  CHECKS_FALLIDOS: "checks_fallidos",
  TAREA_BLOQUEADA: "tarea_bloqueada"
};

const BLOCKER_WEIGHT = {
  [BLOCKER_KIND.DATOS_AUSENTES]: 100,
  [BLOCKER_KIND.DATOS_DESACTUALIZADOS]: 80,
  [BLOCKER_KIND.ESTADO_CORRUPTO]: 75,
  [BLOCKER_KIND.COMPUERTA_HUMANA]: 70,
  [BLOCKER_KIND.ACUSE_PENDIENTE]: 60,
  [BLOCKER_KIND.ACUSE_EXPIRADO]: 58,
  [BLOCKER_KIND.CHECKS_FALLIDOS]: 50,
  [BLOCKER_KIND.TAREA_BLOQUEADA]: 40
};

const BRIDGE_DISCLAIMER =
  "Kort solo lee el registro local y prepara borradores. Founder conserva autorización y ejecución.";

function entryCode(entry) {
  if (entry?.code) return entry.code;
  if (entry?.structured?.code) return entry.structured.code;
  return REGISTRY_STATE_CODE.UNKNOWN;
}

export function projectLifecycleForEntry(status, projectName, entry) {
  if (!status || status.source === "ausente" || status.source === "ilegible" || status.source === "unavailable") {
    return PROJECT_LIFECYCLE.AUSENTE;
  }
  if (!entry) return PROJECT_LIFECYCLE.AUSENTE;
  return lifecycleFromEntry(entry.structured ?? entry, status.freshness);
}

function evidenceFromStatus(status, projectName) {
  const entry = status.projects?.[projectName];
  const history = (status.history ?? []).filter(item => item.project === projectName).slice(0, 3);
  return {
    source: status.source,
    verified: Boolean(status.verified),
    observedAt: status.observedAt ?? null,
    freshness: status.freshness ?? "sin-fecha",
    code: entry ? entryCode(entry) : REGISTRY_STATE_CODE.UNKNOWN,
    title: entry?.title ?? status.title ?? "Sin verificar.",
    links: entry?.links ?? [],
    history
  };
}

export function blockersFromStatus(status, now = Date.now()) {
  const blockers = [];
  const freshness = status?.freshness ?? observationFreshness(status?.observedAt, now);

  if (!status || status.source === "ausente" || status.source === "ilegible" || status.source === "unavailable") {
    blockers.push({
      kind: BLOCKER_KIND.DATOS_AUSENTES,
      project: "*",
      summary: status?.title ?? "Registro no disponible.",
      state: PROJECT_LIFECYCLE.AUSENTE,
      weight: BLOCKER_WEIGHT[BLOCKER_KIND.DATOS_AUSENTES],
      explain: "No hay lectura verificable del observador o snapshot."
    });
    return blockers;
  }

  if (freshness === "obsoleto" || freshness === "sin-fecha") {
    blockers.push({
      kind: BLOCKER_KIND.DATOS_DESACTUALIZADOS,
      project: "*",
      summary: freshness === "obsoleto" ? "El registro está obsoleto." : "Sin fecha de observación.",
      state: PROJECT_LIFECYCLE.DESACTUALIZADO,
      weight: BLOCKER_WEIGHT[BLOCKER_KIND.DATOS_DESACTUALIZADOS],
      explain: `Freshness: ${freshness}.`
    });
  }

  for (const [project, entry] of Object.entries(status.projects ?? {})) {
    const code = entryCode(entry);
    const ack = entry.structured?.ack?.status ?? legacyTitleToAck(entry.title ?? "");

    if (code === REGISTRY_STATE_CODE.CORRUPT) {
      blockers.push({
        kind: BLOCKER_KIND.ESTADO_CORRUPTO,
        project,
        summary: entry.title ?? "Estado corrupto.",
        state: PROJECT_LIFECYCLE.EN_CURSO,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.ESTADO_CORRUPTO],
        explain: "Payload de estado no válido o incompleto."
      });
    }
    if (code === REGISTRY_STATE_CODE.AWAITING_AUTHORIZATION) {
      blockers.push({
        kind: BLOCKER_KIND.COMPUERTA_HUMANA,
        project,
        summary: entry.title ?? titleForCode(code),
        state: PROJECT_LIFECYCLE.ESPERANDO_AUTORIZACION,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.COMPUERTA_HUMANA],
        explain: "Requiere revisión humana de autorización; Kort no ejecuta."
      });
    }
    if (code === REGISTRY_STATE_CODE.CHECKS_FAILED) {
      blockers.push({
        kind: BLOCKER_KIND.CHECKS_FALLIDOS,
        project,
        summary: entry.title ?? "",
        state: PROJECT_LIFECYCLE.EN_CURSO,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.CHECKS_FALLIDOS],
        explain: "Código estructurado CHECKS_FAILED en el registro."
      });
    }
    if (code === REGISTRY_STATE_CODE.BLOCKED) {
      blockers.push({
        kind: BLOCKER_KIND.TAREA_BLOQUEADA,
        project,
        summary: entry.title ?? "",
        state: PROJECT_LIFECYCLE.EN_CURSO,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.TAREA_BLOQUEADA],
        explain: "Tarea bloqueada según código estructurado."
      });
    }
    if (ack === ACK_STATE.PENDING) {
      blockers.push({
        kind: BLOCKER_KIND.ACUSE_PENDIENTE,
        project,
        summary: entry.title ?? "Acuse pendiente.",
        state: PROJECT_LIFECYCLE.EN_CURSO,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.ACUSE_PENDIENTE],
        explain: "Acuse pendiente de confirmación verificable."
      });
    }
    if (ack === ACK_STATE.EXPIRED) {
      blockers.push({
        kind: BLOCKER_KIND.ACUSE_EXPIRADO,
        project,
        summary: entry.title ?? "Acuse expirado.",
        state: PROJECT_LIFECYCLE.EN_CURSO,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.ACUSE_EXPIRADO],
        explain: "Acuse expirado; requiere renovación en Founder."
      });
    }
  }

  if (!blockers.length && Object.keys(status.projects ?? {}).length === 0) {
    blockers.push({
      kind: BLOCKER_KIND.DATOS_AUSENTES,
      project: "*",
      summary: status.title ?? "Sin proyectos en el registro.",
      state: PROJECT_LIFECYCLE.AUSENTE,
      weight: BLOCKER_WEIGHT[BLOCKER_KIND.DATOS_AUSENTES],
      explain: "No hay entradas de proyecto en la lectura actual."
    });
  }

  return blockers;
}

function titleForCode(code) {
  switch (code) {
    case REGISTRY_STATE_CODE.AWAITING_AUTHORIZATION:
      return "Revisar el estado de autorización en Founder.";
    default:
      return "Estado registrado.";
  }
}

export { pendingAcksFromStatus };

export function consultProjects(status) {
  const projects = Object.keys(status?.projects ?? {});
  if (!projects.length) {
    return {
      readOnly: true,
      disclaimer: BRIDGE_DISCLAIMER,
      global: evidenceFromStatus(status ?? {}, "Founder"),
      items: []
    };
  }
  const items = projects.sort().map(name => ({
    name,
    lifecycle: projectLifecycleForEntry(status, name, status.projects[name]),
    evidence: evidenceFromStatus(status, name)
  }));
  return { readOnly: true, disclaimer: BRIDGE_DISCLAIMER, global: evidenceFromStatus(status, "Founder"), items };
}

export function recommendPriorities(status, now = Date.now()) {
  const blockers = blockersFromStatus(status, now);
  const sorted = [...blockers].sort((a, b) => {
    if (b.weight !== a.weight) return b.weight - a.weight;
    if (a.project !== b.project) return a.project.localeCompare(b.project);
    return a.kind.localeCompare(b.kind);
  });
  return sorted.map((item, index) => ({
    rank: index + 1,
    project: item.project,
    kind: item.kind,
    state: item.state,
    action: priorityAction(item),
    because: item.explain,
    summary: item.summary
  }));
}

function priorityAction(blocker) {
  switch (blocker.kind) {
    case BLOCKER_KIND.DATOS_AUSENTES:
      return "Restaurar lectura del observador o snapshot antes de decidir.";
    case BLOCKER_KIND.DATOS_DESACTUALIZADOS:
      return "Actualizar el registro local o confirmar la última observación.";
    case BLOCKER_KIND.ESTADO_CORRUPTO:
      return "Reparar o regenerar el payload de estado en el observador.";
    case BLOCKER_KIND.COMPUERTA_HUMANA:
      return "Revisar autorización en Founder; no despachar desde Kort.";
    case BLOCKER_KIND.ACUSE_PENDIENTE:
    case BLOCKER_KIND.ACUSE_EXPIRADO:
      return "Registrar o renovar acuse pendiente en el flujo gobernado de Founder.";
    case BLOCKER_KIND.CHECKS_FALLIDOS:
      return "Corregir comprobaciones fallidas antes de nueva delegación.";
    case BLOCKER_KIND.TAREA_BLOQUEADA:
      return "Desbloquear dependencias indicadas en el registro.";
    default: {
      const unexpected = blocker.kind;
      throw new Error("Bloqueo no reconocido: " + unexpected);
    }
  }
}

export function prepareDelegationDraft({ project, scope, acceptanceCriteria = [], status, blockers = null, now = Date.now() }) {
  const resolvedBlockers = blockers ?? blockersFromStatus(status, now);
  const projectBlockers = resolvedBlockers.filter(
    item => item.project === project || (item.project === "*" && project)
  );
  const criteria = acceptanceCriteria.length
    ? acceptanceCriteria
    : [
        "Objetivo acotado y verificable en el registro local.",
        "Sin despacho automático desde Kort.",
        "Aprobación humana explícita en Founder antes de ejecutar."
      ];
  return {
    schema: "founder-delegation-draft-v0",
    dispatch: false,
    requiresHumanApproval: true,
    requiresHumanAuthorization: true,
    project: project ?? "sin-proyecto",
    scope: scope ?? "Sin alcance detallado.",
    acceptanceCriteria: criteria,
    blockersAddressed: projectBlockers.map(item => ({ kind: item.kind, summary: item.summary })),
    rationale: projectBlockers.length
      ? "Borrador derivado de bloqueos detectados en solo lectura."
      : "Borrador genérico sin bloqueos críticos detectados.",
    disclaimer: BRIDGE_DISCLAIMER
  };
}

export function analyzeFounderBridge(status, now = Date.now()) {
  return {
    consult: consultProjects(status),
    blockers: blockersFromStatus(status, now),
    priorities: recommendPriorities(status, now),
    pendingAcks: pendingAcksFromStatus(status),
    disclaimer: BRIDGE_DISCLAIMER
  };
}

export function formatProjectsReport(consult) {
  const lines = ["Consulta de proyectos (solo lectura)."];
  if (!consult.items.length) {
    lines.push(consult.global.title);
    lines.push(`Estado global: ${PROJECT_LIFECYCLE.AUSENTE}.`);
  } else {
    for (const item of consult.items) {
      const obs = item.evidence.observedAt ? ` Observado: ${item.evidence.observedAt}.` : "";
      lines.push(`${item.name} · ${item.lifecycle} · code=${item.evidence.code} · ${item.evidence.title}${obs}`);
    }
  }
  lines.push(consult.disclaimer);
  return lines.join("\n");
}

export function formatBlockersReport(blockers) {
  const lines = ["Bloqueos detectados (lectura local)."];
  if (!blockers.length) {
    lines.push("No se detectan bloqueos en el registro actual.");
  } else {
    for (const item of blockers) {
      lines.push(`${item.kind} · ${item.project} · ${item.state} · ${item.summary}`);
    }
  }
  lines.push(BRIDGE_DISCLAIMER);
  return lines.join("\n");
}

export function formatPrioritiesReport(priorities) {
  const lines = ["Prioridades recomendadas (deterministas)."];
  if (!priorities.length) {
    lines.push("Sin recomendaciones: registro vacío o sin bloqueos.");
  } else {
    for (const item of priorities) {
      lines.push(`${item.rank}. ${item.project} (${item.kind}) — ${item.action} Motivo: ${item.because}`);
    }
  }
  lines.push(BRIDGE_DISCLAIMER);
  return lines.join("\n");
}

export function formatDelegationDraftText(draft) {
  const criteria = draft.acceptanceCriteria.map(line => `- ${line}`).join("\n");
  return [
    "Borrador de delegación (no despachado).",
    `Proyecto: ${draft.project}`,
    `Alcance: ${draft.scope}`,
    "Criterios de aceptación:",
    criteria,
    `dispatch: ${draft.dispatch}`,
    `requiresHumanApproval: ${draft.requiresHumanApproval}`,
    `requiresHumanAuthorization: ${draft.requiresHumanAuthorization}`,
    draft.disclaimer
  ].join("\n");
}

/**
 * Fábrica desacoplada: inyecta loadFounderStatus o un snapshot ya interpretado.
 */
export function createFounderBridge(options = {}) {
  const loader = options.loadStatus ?? ((opts = {}) => loadFounderStatus({ ...options, ...opts }));
  return {
    async readAnalysis(loadOpts = {}) {
      const status = await loader(loadOpts);
      const now = Number.isFinite(loadOpts.now) ? loadOpts.now : Date.now();
      return { status, analysis: analyzeFounderBridge(status, now) };
    },
    prepareDelegationDraft(args) {
      return prepareDelegationDraft(args);
    }
  };
}