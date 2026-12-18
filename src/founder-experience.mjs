import {
  BLOCKER_KIND,
  blockersFromStatus,
  prepareDelegationDraft,
  recommendPriorities
} from "./founder-bridge.mjs";
import { observationFreshness, OBSERVER_STALE_MS } from "./founder-status.mjs";
import {
  ACK_STATE,
  PROJECT_LIFECYCLE,
  REGISTRY_STATE_CODE,
  lifecycleFromEntry,
  pendingAcksFromStatus
} from "./founder-structured.mjs";

const EXPERIENCE_DISCLAIMER =
  "Respuesta basada en lectura local. Sin recibo verificable de ejecución no se confirma ningún despacho.";

export const EXPERIENCE_QUESTION = {
  PROJECTS: "projects",
  BLOCKED: "blocked",
  AUTHORIZATION: "authorization",
  CHANGES: "changes",
  RECOMMEND: "recommend"
};

function dataAge(status, now) {
  if (!status?.observedAt) return { ageMs: null, stale: true };
  const observed = Date.parse(status.observedAt);
  if (!Number.isFinite(observed)) return { ageMs: null, stale: true };
  const ageMs = Math.max(0, now - observed);
  return { ageMs, stale: ageMs > OBSERVER_STALE_MS };
}

function evidenceLine({ project, source, observedAt, freshness, code, title }) {
  const ts = observedAt ? `timestamp=${observedAt}` : "timestamp=desconocido";
  return `[evidencia] proyecto=${project} fuente=${source} ${ts} freshness=${freshness} code=${code} · ${title}`;
}

function abstention(questionId, reason, status) {
  return {
    questionId,
    abstain: true,
    stale: false,
    ageMs: null,
    evidence: [],
    text: `Me abstengo: ${reason} ${EXPERIENCE_DISCLAIMER}`,
    delegationDraft: null,
    requiresHumanAuthorization: true
  };
}

export function answerExperienceQuestion(questionId, status, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const registroAusente =
    !status || status.source === "ausente" || status.source === "ilegible" || status.source === "unavailable";
  if (registroAusente && questionId !== EXPERIENCE_QUESTION.BLOCKED) {
    return abstention(questionId, "no hay registro verificable del observador o snapshot.", status);
  }
  if (registroAusente && questionId === EXPERIENCE_QUESTION.BLOCKED) {
    return answerBlocked(status ?? { source: "unavailable", projects: {}, history: [] }, {
      stale: true,
      ageMs: null,
      freshness: "sin-fecha",
      staleNote: "Sin registro verificable.",
      now
    });
  }

  const { ageMs, stale } = dataAge(status, now);
  const freshness = status.freshness ?? observationFreshness(status.observedAt, now);
  const staleNote = stale
    ? `Aviso: datos antiguos (ageMs=${ageMs ?? "?"}, umbral=${OBSERVER_STALE_MS}).`
    : ageMs != null
      ? `Frescura: ageMs=${ageMs}.`
      : "Sin métrica de antigüedad.";

  switch (questionId) {
    case EXPERIENCE_QUESTION.PROJECTS:
      return answerProjects(status, { stale, ageMs, freshness, staleNote });
    case EXPERIENCE_QUESTION.BLOCKED:
      return answerBlocked(status, { stale, ageMs, freshness, staleNote, now });
    case EXPERIENCE_QUESTION.AUTHORIZATION:
      return answerAuthorization(status, { stale, ageMs, freshness, staleNote });
    case EXPERIENCE_QUESTION.CHANGES:
      return answerChanges(status, { stale, ageMs, freshness, staleNote, now });
    case EXPERIENCE_QUESTION.RECOMMEND:
      return answerRecommend(status, { stale, ageMs, freshness, staleNote, now });
    default: {
      const unexpected = questionId;
      throw new Error("Pregunta de experiencia no reconocida: " + unexpected);
    }
  }
}

function answerProjects(status, meta) {
  const projects = Object.entries(status.projects ?? {});
  if (!projects.length) {
    return abstention(EXPERIENCE_QUESTION.PROJECTS, "el registro no lista proyectos.", status);
  }
  const evidence = [];
  const lines = ["¿Cómo van mis proyectos? (evidencia estructurada)"];
  for (const [name, entry] of projects.sort((a, b) => a[0].localeCompare(b[0]))) {
    const lifecycle = lifecycleFromEntry(entry.structured ?? { code: entry.code }, meta.freshness);
    evidence.push(
      evidenceLine({
        project: name,
        source: status.source,
        observedAt: status.observedAt,
        freshness: meta.freshness,
        code: entry.code ?? REGISTRY_STATE_CODE.UNKNOWN,
        title: entry.title
      })
    );
    lines.push(`${name} · lifecycle=${lifecycle} · code=${entry.code ?? "UNKNOWN"} · ${entry.title}`);
  }
  lines.push(meta.staleNote);
  lines.push(EXPERIENCE_DISCLAIMER);
  return {
    questionId: EXPERIENCE_QUESTION.PROJECTS,
    abstain: false,
    stale: meta.stale,
    ageMs: meta.ageMs,
    evidence,
    text: lines.join("\n"),
    delegationDraft: null,
    requiresHumanAuthorization: true
  };
}

function answerBlocked(status, meta) {
  const blockers = blockersFromStatus(status, meta.now);
  if (!blockers.length) {
    return {
      questionId: EXPERIENCE_QUESTION.BLOCKED,
      abstain: false,
      stale: meta.stale,
      ageMs: meta.ageMs,
      evidence: [
        evidenceLine({
          project: "*",
          source: status.source,
          observedAt: status.observedAt,
          freshness: meta.freshness,
          code: "NONE",
          title: "Sin bloqueos detectados"
        })
      ],
      text: ["¿Qué está bloqueado?", "No se detectan bloqueos estructurados en el registro actual.", meta.staleNote, EXPERIENCE_DISCLAIMER].join(
        "\n"
      ),
      delegationDraft: null,
      requiresHumanAuthorization: true
    };
  }
  const evidence = blockers.map(b =>
    evidenceLine({
      project: b.project,
      source: status.source,
      observedAt: status.observedAt,
      freshness: meta.freshness,
      code: b.kind,
      title: b.summary
    })
  );
  const lines = ["¿Qué está bloqueado?"];
  for (const b of blockers) {
    lines.push(`${b.kind} · ${b.project} · state=${b.state} · ${b.summary}`);
  }
  lines.push(meta.staleNote);
  lines.push(EXPERIENCE_DISCLAIMER);
  return {
    questionId: EXPERIENCE_QUESTION.BLOCKED,
    abstain: false,
    stale: meta.stale,
    ageMs: meta.ageMs,
    evidence,
    text: lines.join("\n"),
    delegationDraft: null,
    requiresHumanAuthorization: true
  };
}

function answerAuthorization(status, meta) {
  const needs = [];
  for (const [project, entry] of Object.entries(status.projects ?? {})) {
    const code = entry.code ?? REGISTRY_STATE_CODE.UNKNOWN;
    if (code === REGISTRY_STATE_CODE.AWAITING_AUTHORIZATION || code === REGISTRY_STATE_CODE.NO_AUTHORIZED_WORK) {
      needs.push({ project, code, title: entry.title });
    }
  }
  const pendingAcks = pendingAcksFromStatus(status);
  if (!needs.length && !pendingAcks.length) {
    return {
      questionId: EXPERIENCE_QUESTION.AUTHORIZATION,
      abstain: false,
      stale: meta.stale,
      ageMs: meta.ageMs,
      evidence: [
        evidenceLine({
          project: "*",
          source: status.source,
          observedAt: status.observedAt,
          freshness: meta.freshness,
          code: "NONE",
          title: "Sin compuertas de autorización detectadas"
        })
      ],
      text: [
        "¿Qué necesita mi autorización?",
        "Nada pendiente de autorización humana según códigos estructurados actuales.",
        meta.staleNote,
        EXPERIENCE_DISCLAIMER
      ].join("\n"),
      delegationDraft: null,
      requiresHumanAuthorization: true
    };
  }
  const evidence = [];
  const lines = ["¿Qué necesita mi autorización?"];
  for (const item of needs) {
    evidence.push(
      evidenceLine({
        project: item.project,
        source: status.source,
        observedAt: status.observedAt,
        freshness: meta.freshness,
        code: item.code,
        title: item.title
      })
    );
    const label =
      item.code === REGISTRY_STATE_CODE.NO_AUTHORIZED_WORK
        ? "sin trabajo autorizado (no es proyecto terminado)"
        : "esperando autorización humana";
    lines.push(`${item.project} · ${label} · code=${item.code} · ${item.title}`);
  }
  for (const ack of pendingAcks) {
    evidence.push(
      evidenceLine({
        project: ack.project,
        source: ack.source,
        observedAt: ack.observedAt,
        freshness: meta.freshness,
        code: `ACK_${ack.ackStatus}`,
        title: ack.title
      })
    );
    lines.push(`${ack.project} · acuse_${ack.ackStatus.toLowerCase()} · ${ack.title}`);
  }
  const draft = prepareDelegationDraft({
    project: needs[0]?.project ?? pendingAcks[0]?.project ?? "Founder",
    scope: "Revisar autorizaciones y acuses pendientes detectados en lectura local.",
    status
  });
  lines.push(meta.staleNote);
  lines.push("Borrador de delegación preparado (no ejecutado; requiere autorización humana).");
  lines.push(EXPERIENCE_DISCLAIMER);
  return {
    questionId: EXPERIENCE_QUESTION.AUTHORIZATION,
    abstain: false,
    stale: meta.stale,
    ageMs: meta.ageMs,
    evidence,
    text: lines.join("\n"),
    delegationDraft: { ...draft, requiresHumanAuthorization: true, dispatch: false },
    requiresHumanAuthorization: true
  };
}

function answerChanges(status, meta) {
  const history = status.history ?? [];
  if (!history.length) {
    return abstention(EXPERIENCE_QUESTION.CHANGES, "no hay historial registrado para comparar.", status);
  }
  const cutoff = meta.now - 24 * 60 * 60 * 1000;
  const recent = history.filter(item => {
    const t = Date.parse(item.at);
    return Number.isFinite(t) && t >= cutoff;
  });
  const evidence = recent.slice(0, 8).map(item =>
    evidenceLine({
      project: item.project,
      source: status.source,
      observedAt: item.at,
      freshness: meta.freshness,
      code: item.code ?? REGISTRY_STATE_CODE.UNKNOWN,
      title: item.title
    })
  );
  if (!recent.length) {
    return {
      questionId: EXPERIENCE_QUESTION.CHANGES,
      abstain: false,
      stale: meta.stale,
      ageMs: meta.ageMs,
      evidence: [],
      text: [
        "¿Qué ha cambiado desde ayer?",
        "No hay entradas en las últimas 24h en el historial local.",
        meta.staleNote,
        EXPERIENCE_DISCLAIMER
      ].join("\n"),
      delegationDraft: null,
      requiresHumanAuthorization: true
    };
  }
  const lines = ["¿Qué ha cambiado desde ayer?"];
  for (const item of recent.slice(0, 8)) {
    lines.push(`${item.at} · ${item.project} — code=${item.code ?? "UNKNOWN"} — ${item.title}`);
  }
  lines.push(meta.staleNote);
  lines.push(EXPERIENCE_DISCLAIMER);
  return {
    questionId: EXPERIENCE_QUESTION.CHANGES,
    abstain: false,
    stale: meta.stale,
    ageMs: meta.ageMs,
    evidence,
    text: lines.join("\n"),
    delegationDraft: null,
    requiresHumanAuthorization: true
  };
}

function answerRecommend(status, meta) {
  const priorities = recommendPriorities(status, meta.now);
  if (!priorities.length) {
    return abstention(EXPERIENCE_QUESTION.RECOMMEND, "no hay prioridades derivables del registro.", status);
  }
  const top = priorities[0];
  const evidence = priorities.slice(0, 5).map(p =>
    evidenceLine({
      project: p.project,
      source: status.source,
      observedAt: status.observedAt,
      freshness: meta.freshness,
      code: p.kind,
      title: p.summary
    })
  );
  const draft = prepareDelegationDraft({
    project: top.project === "*" ? "Founder" : top.project,
    scope: top.action,
    status
  });
  const lines = [
    "¿Qué me recomiendas hacer ahora?",
    `1. ${top.project} (${top.kind}) — ${top.action}`,
    `Motivo: ${top.because}`,
    meta.staleNote,
    "Propuesta: borrador de delegación (no ejecutado).",
    EXPERIENCE_DISCLAIMER
  ];
  return {
    questionId: EXPERIENCE_QUESTION.RECOMMEND,
    abstain: false,
    stale: meta.stale,
    ageMs: meta.ageMs,
    evidence,
    text: lines.join("\n"),
    delegationDraft: { ...draft, requiresHumanAuthorization: true, dispatch: false },
    requiresHumanAuthorization: true
  };
}

export function experienceQuestionFromIntent(kind) {
  switch (kind) {
    case "experience-projects":
      return EXPERIENCE_QUESTION.PROJECTS;
    case "experience-blocked":
      return EXPERIENCE_QUESTION.BLOCKED;
    case "experience-authorization":
      return EXPERIENCE_QUESTION.AUTHORIZATION;
    case "experience-changes":
      return EXPERIENCE_QUESTION.CHANGES;
    case "experience-recommend":
      return EXPERIENCE_QUESTION.RECOMMEND;
    default:
      return null;
  }
}

export function neverConfirmExecutionWithoutReceipt(receipt) {
  if (!receipt || typeof receipt !== "object") return true;
  if (receipt.estado === "confirmada" && receipt.id) return false;
  return true;
}

export function guardExecutionLanguage(text, receipt, lang = "es") {
  if (!neverConfirmExecutionWithoutReceipt(receipt) && receipt?.estado === "confirmada") {
    return text;
  }
  const executionClaim =
    /\b(?:se ha|ha sido|fue|está)\s+(?:ejecutad[oa]|despachad[oa])\b|\bconfirmad[oa]\s+en\s+founder\b|\b(?:a été|est)\s+(?:exécuté|dépêché)\b|\b(?:is|werd)\s+(?:uitgevoerd|verzonden)\b/i;
  if (executionClaim.test(text)) {
    const notes = {
      es: "Aclaración: no hay recibo verificable de ejecución en este turno.",
      en: "Note: no verifiable execution receipt for this turn.",
      fr: "Précision : aucun reçu d'exécution vérifiable pour ce tour.",
      nl: "Verduidelijking: geen verifieerbaar uitvoeringsbewijs voor deze beurt."
    };
    const note = notes[lang] ?? notes.es;
    return `${text}\n\n${note}`;
  }
  return text;
}