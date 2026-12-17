import { loadFounderStatus, observationFreshness } from "./founder-status.mjs";

export const PROJECT_STATE = {
  AUSENTE: "ausente",
  DESACTUALIZADO: "desactualizado",
  EN_CURSO: "en_curso",
  TERMINADO: "terminado"
};

export const BLOCKER_KIND = {
  DATOS_AUSENTES: "datos_ausentes",
  DATOS_DESACTUALIZADOS: "datos_desactualizados",
  COMPUERTA_HUMANA: "compuerta_humana",
  ACUSE_PENDIENTE: "acuse_pendiente",
  CHECKS_FALLIDOS: "checks_fallidos",
  TAREA_BLOQUEADA: "tarea_bloqueada"
};

const BLOCKER_WEIGHT = {
  [BLOCKER_KIND.DATOS_AUSENTES]: 100,
  [BLOCKER_KIND.DATOS_DESACTUALIZADOS]: 80,
  [BLOCKER_KIND.COMPUERTA_HUMANA]: 70,
  [BLOCKER_KIND.ACUSE_PENDIENTE]: 60,
  [BLOCKER_KIND.CHECKS_FALLIDOS]: 50,
  [BLOCKER_KIND.TAREA_BLOQUEADA]: 40
};

const BRIDGE_DISCLAIMER =
  "Kort solo lee el registro local y prepara borradores. Founder conserva autorización y ejecución.";

function idleTitle(title) {
  return /sin trabajo autorizado en el registro/i.test(title ?? "");
}

function humanGateTitle(title) {
  return /revisar el estado de autorización/i.test(title ?? "");
}

function ackPendingTitle(title) {
  return /falta un acuse/i.test(title ?? "");
}

function failedChecksTitle(title) {
  return /\b(?:check|checks|ci|pruebas)\b.*\b(?:fallid|rojo|no pas)/i.test(title ?? "")
    || /\bfallid[oa]s?\b.*\b(?:check|checks|ci)\b/i.test(title ?? "");
}

function blockedTaskTitle(title) {
  return /\bbloquead[oa]\b/i.test(title ?? "") || /\bpending\b/i.test(title ?? "");
}

export function projectLifecycleForEntry(status, projectName, entry) {
  if (!status || status.source === "ausente" || status.source === "ilegible" || status.source === "unavailable") {
    return PROJECT_STATE.AUSENTE;
  }
  if (!entry) return PROJECT_STATE.AUSENTE;
  if (status.freshness === "obsoleto" || status.freshness === "sin-fecha") {
    return PROJECT_STATE.DESACTUALIZADO;
  }
  const title = entry.title ?? "";
  if (idleTitle(title)) return PROJECT_STATE.TERMINADO;
  if (humanGateTitle(title) || ackPendingTitle(title) || failedChecksTitle(title) || blockedTaskTitle(title)) {
    return PROJECT_STATE.EN_CURSO;
  }
  return PROJECT_STATE.EN_CURSO;
}

function evidenceFromStatus(status, projectName) {
  const entry = status.projects?.[projectName];
  const history = (status.history ?? []).filter(item => item.project === projectName).slice(0, 3);
  return {
    source: status.source,
    verified: Boolean(status.verified),
    observedAt: status.observedAt ?? null,
    freshness: status.freshness ?? "sin-fecha",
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
      state: PROJECT_STATE.AUSENTE,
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
      state: PROJECT_STATE.DESACTUALIZADO,
      weight: BLOCKER_WEIGHT[BLOCKER_KIND.DATOS_DESACTUALIZADOS],
      explain: `Freshness: ${freshness}.`
    });
  }

  for (const [project, entry] of Object.entries(status.projects ?? {})) {
    const title = entry?.title ?? "";
    if (humanGateTitle(title)) {
      blockers.push({
        kind: BLOCKER_KIND.COMPUERTA_HUMANA,
        project,
        summary: title,
        state: PROJECT_STATE.EN_CURSO,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.COMPUERTA_HUMANA],
        explain: "Requiere revisión humana de autorización; Kort no ejecuta."
      });
    }
    if (ackPendingTitle(title)) {
      blockers.push({
        kind: BLOCKER_KIND.ACUSE_PENDIENTE,
        project,
        summary: title,
        state: PROJECT_STATE.EN_CURSO,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.ACUSE_PENDIENTE],
        explain: "Falta acuse verificable en el registro local."
      });
    }
    if (failedChecksTitle(title)) {
      blockers.push({
        kind: BLOCKER_KIND.CHECKS_FALLIDOS,
        project,
        summary: title,
        state: PROJECT_STATE.EN_CURSO,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.CHECKS_FALLIDOS],
        explain: "El título del registro indica comprobaciones fallidas."
      });
    }
    if (blockedTaskTitle(title) && !humanGateTitle(title)) {
      blockers.push({
        kind: BLOCKER_KIND.TAREA_BLOQUEADA,
        project,
        summary: title,
        state: PROJECT_STATE.EN_CURSO,
        weight: BLOCKER_WEIGHT[BLOCKER_KIND.TAREA_BLOQUEADA],
        explain: "El registro marca la tarea como bloqueada o pendiente."
      });
    }
  }

  if (!blockers.length && Object.keys(status.projects ?? {}).length === 0) {
    blockers.push({
      kind: BLOCKER_KIND.DATOS_AUSENTES,
      project: "*",
      summary: status.title ?? "Sin proyectos en el registro.",
      state: PROJECT_STATE.AUSENTE,
      weight: BLOCKER_WEIGHT[BLOCKER_KIND.DATOS_AUSENTES],
      explain: "No hay entradas de proyecto en la lectura actual."
    });
  }

  return blockers;
}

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
    case BLOCKER_KIND.COMPUERTA_HUMANA:
      return "Revisar autorización en Founder; no despachar desde Kort.";
    case BLOCKER_KIND.ACUSE_PENDIENTE:
      return "Registrar acuse pendiente en el flujo gobernado de Founder.";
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
    disclaimer: BRIDGE_DISCLAIMER
  };
}

export function formatProjectsReport(consult) {
  const lines = ["Consulta de proyectos (solo lectura)."];
  if (!consult.items.length) {
    lines.push(consult.global.title);
    lines.push(`Estado global: ${PROJECT_STATE.AUSENTE}.`);
  } else {
    for (const item of consult.items) {
      const obs = item.evidence.observedAt ? ` Observado: ${item.evidence.observedAt}.` : "";
      lines.push(`${item.name} · ${item.lifecycle} · ${item.evidence.title}${obs}`);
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