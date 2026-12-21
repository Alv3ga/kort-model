import {
  FINANCE_PATTERNS,
  FORGET_PATTERNS,
  LIST_PATTERNS,
  PURGE_PATTERNS,
  REMEMBER_PATTERNS,
  RULE_FORGET_PATTERNS,
  RULE_LEARN_PATTERNS,
  RULE_LIST_PATTERNS,
  RULE_PURGE_PATTERNS
} from "./i18n/intent-patterns.mjs";

function match(text, pattern) {
  return text.match(pattern);
}

function matchAny(text, patterns) {
  for (const pattern of patterns) {
    const found = match(text, pattern);
    if (found) return found;
  }
  return null;
}

export function interpret(input) {
  const text = input.trim().replace(/\s+/g, " ").replace(/^[¿¡]+/u, "").replace(/[.!?]+$/u, "");
  if (!text) return { kind: "chat", text: "" };

  let found = matchAny(text, REMEMBER_PATTERNS);
  if (found) return { kind: "remember", value: found[1].trim() };

  for (const pattern of LIST_PATTERNS) {
    if (pattern.test(text)) return { kind: "list" };
  }
  if (/^exporta(?:r)?(?: la)? memoria$/i.test(text) || /^export (?:my )?memory$/i.test(text)) {
    return { kind: "export" };
  }

  found = matchAny(text, FORGET_PATTERNS);
  if (found) return { kind: "forget", ref: found[1].trim() };

  found = matchAny(text, PURGE_PATTERNS);
  if (found) return { kind: "purge", ref: found[1].trim() };

  found = matchAny(text, RULE_LEARN_PATTERNS);
  if (found) return { kind: "rule-learn", trigger: found[1].trim(), instruction: found[2].trim() };

  for (const pattern of RULE_LIST_PATTERNS) {
    if (pattern.test(text)) return { kind: "rule-list" };
  }

  found = matchAny(text, RULE_FORGET_PATTERNS);
  if (found) return { kind: "rule-forget", ref: found[1].trim() };

  found = matchAny(text, RULE_PURGE_PATTERNS);
  if (found) return { kind: "rule-purge", ref: found[1].trim() };

  found = match(text, /^corrige\s+(?:el\s+)?recuerdo\s+(\S+)\s+(?:a|por|:)\s+(.+)$/i);
  if (found) return { kind: "correct", id: found[1], value: found[2].trim() };

  found = match(text, /^corrige\s+[«"]([^»"]+)[»"]\s+por\s+[«"]([^»"]+)[»"]$/i);
  if (found) return { kind: "correct-match", previous: found[1].trim(), value: found[2].trim() };

  found = match(
    text,
    /^(?:crea(?:r)?(?:\s+un)?\s+seguimiento(?:\s+persistente)?|haz(?:me)?\s+un\s+seguimiento|sigue(?:me)?|recu[eé]rdame\s+seguir)\s*[:\-]?\s*(.+)$/i
  );
  if (found) return { kind: "followup-create", text: found[1].trim() };
  if (/^(?:lista(?:r)?(?:\s+los)?\s+seguimientos(?:\s+persistentes)?|seguimientos persistentes|mis seguimientos persistentes)$/i.test(text)) {
    return { kind: "followup-list" };
  }
  found = match(text, /^(?:pausa(?:r)?|aplaza(?:r)?)\s+(?:el\s+)?seguimiento(?:\s+(.+))?$/i);
  if (found) return { kind: "followup-pause", target: (found[1] ?? "").trim() };
  found = match(text, /^(?:reanuda(?:r)?|reactiva(?:r)?)\s+(?:el\s+)?seguimiento(?:\s+(.+))?$/i);
  if (found) return { kind: "followup-resume", target: (found[1] ?? "").trim() };
  found = match(text, /^(?:borra(?:r)?|elimina(?:r)?|olvida(?:r)?)\s+(?:el\s+)?seguimiento(?:\s+(.+))?$/i);
  if (found) return { kind: "followup-delete", target: (found[1] ?? "").trim() };
  if (
    /^(?:(?:revisa|consulta|observa|mira)\s+(?:el\s+)?)?(?:sme\s*fund(?:\s*2027)?|fondo\s+pyme(?:\s+2027)?)$/i.test(text) ||
    /\bsme\s*fund\b/i.test(text)
  ) {
    const audience = /\bkortia\b/i.test(text) ? "kortia" : /\bfounder\b/i.test(text) ? "founder" : "kort";
    return { kind: "sme-fund-observe", audience };
  }
  if (/^(?:av[ií]same|recu[eé]rdame|pon(?:me)? un recordatorio|crea(?:me)? un aviso)\b/i.test(text)) {
    return { kind: "remind" };
  }
  if (/^(?:borra|elimina|env[ií]a|manda)\b.*\b(?:correos?|emails?|gmail)\b/i.test(text)) {
    return { kind: "external" };
  }
  if (
    /^(?:lee|leer|revisa|revisar|consulta|consultar|muestra|mostrar)\s+(?:mi\s+|el\s+|la\s+)?(?:correo|gmail|bandeja)(?:\s+.*)?$/i.test(
      text
    ) ||
    /^(?:qu[eé] hay en (?:mi\s+)?(?:correo|gmail)|gmail)$/i.test(text)
  ) {
    return { kind: "gmail-read" };
  }
  if (
    /^(?:lee|leer|revisa|revisar|consulta|consultar|muestra|mostrar)\s+(?:mi\s+|el\s+|la\s+)?(?:agenda|calendario|calendar)(?:\s+.*)?$/i.test(
      text
    ) ||
    /^(?:qu[eé] hay en (?:mi\s+)?(?:agenda|calendario)|agenda|calendario)$/i.test(text)
  ) {
    return { kind: "calendar-read" };
  }
  found = match(
    text,
    /^(?:busca|buscar|consulta|consultar)\s+(?:en\s+)?(?:mis\s+)?documentos(?:\s+locales)?(?:\s+(?:sobre|acerca de|:))?\s+(.+)$/i
  );
  if (found) return { kind: "rag-search", query: found[1].trim() };
  if (
    /^(?:indexa|indexar|lee|leer|ingiere|ingerir)\s+(?:mis\s+)?documentos(?:\s+locales)?$/i.test(text)
  ) {
    return { kind: "rag-ingest" };
  }
  if (
    /^(?:trabajos(?:\s+persistentes)?|estado de (?:los\s+)?trabajos|lista de trabajos|jobs)$/i.test(text)
  ) {
    return { kind: "jobs-list" };
  }
  if (/^(?:estado de (?:gmail|calendar|correo|agenda)|conectar (?:gmail|calendar|google))$/i.test(text)) {
    return { kind: "personal-oauth-status" };
  }
  if (/^(?:resumen (?:del d[ií]a|diario)|qu[eé] tengo hoy|daily summary)$/i.test(text)) {
    return { kind: "personal-daily-summary" };
  }
  if (/^(?:mi agenda|agenda de hoy|qu[eé] reuniones tengo|mis citas|my calendar)$/i.test(text)) {
    return { kind: "personal-calendar" };
  }
  if (/^(?:correos pendientes|qu[eé] correos tengo|revisa mi correo|mis correos|pending emails)$/i.test(text)) {
    return { kind: "personal-emails" };
  }
  if (/^(?:organiza mi d[ií]a|revisa mi d[ií]a|inteligencia personal|prueba personal|planifica mi d[ií]a)$/i.test(text)) {
    return { kind: "personal-intelligence-check" };
  }
  if (/^(?:seguimientos activos|mis seguimientos|avisos activos)$/i.test(text)) {
    return { kind: "personal-followups" };
  }
  if (/^(?:no vuelvas a avisarme de esto|silencia este aviso|no me vuelvas a avisar de esto)$/i.test(text)) {
    return { kind: "personal-suppress-last" };
  }
  for (const pattern of FINANCE_PATTERNS) {
    if (pattern.test(text)) return { kind: "finance" };
  }
  found = match(
    text,
    /^incorpora(?:r)?\s+(?:esta\s+)?factura(?:\s+y\s+dime\s+c[oó]mo\s+afecta\s+(?:a\s+)?mis\s+gastos.*)?(?:\s+(.+))?$/i
  );
  if (found) {
    return { kind: "kortia-invoice", payloadRaw: (found[1] ?? "").trim() };
  }
  if (
    /\brevisa\s+c[oó]mo\s+va\b/i.test(text) &&
    /\bencarga\s+a\s+founder\b/i.test(text)
  ) {
    const projectMatch = text.match(/\b(?:va|estado de)\s+([A-Za-z][\w-]*)/i);
    return {
      kind: "director-review",
      project: projectMatch?.[1] ?? "Kortia",
      raw: text
    };
  }
  if (/(?:^|\s)(?:qu[eé] cambi[oó]|novedades|historial de proyectos)(?=\s|$)/iu.test(text)) return { kind: "changes" };
  if (/(?:^|\s)(?:qui[eé]n respondi[oó]|acuses?)(?=\s|$)/iu.test(text)) return { kind: "acks" };
  found = match(
    text,
    /^(?:prepara|redacta) (?:un )?borrador de delegaci[oó]n(?:\s+para\s+(\S+))?(?:\s+(?:sobre|acerca de)\s+(.+))?$/i
  );
  if (found) {
    return {
      kind: "founder-delegate",
      project: (found[1] ?? "Founder").trim(),
      scope: (found[2] ?? "").trim()
    };
  }
  found = match(text, /^(?:prepara|redacta) un borrador(?: de trabajo)?(?:\s+(?:sobre|para)\s+(.+))?$/i);
  if (found) return { kind: "draft", value: (found[1] ?? "").trim() };
  if (/^(?:prepara|redacta) (?:un )?borrador\b/i.test(text)) return { kind: "draft", value: "" };
  if (/^(?:c[oó]mo van mis proyectos|estado de mis proyectos)$/i.test(text)) {
    return { kind: "experience-projects" };
  }
  if (/^(?:qu[eé] est[aá] bloqueado|bloqueos(?: detectados)?|detecta bloqueos)$/i.test(text)) {
    return { kind: "experience-blocked" };
  }
  if (/^(?:qu[eé] necesita mi autorizaci[oó]n|qu[eé] requiere mi autorizaci[oó]n)$/i.test(text)) {
    return { kind: "experience-authorization" };
  }
  if (/^(?:qu[eé] ha cambiado desde ayer|cambios desde ayer)$/i.test(text)) {
    return { kind: "experience-changes" };
  }
  if (/^(?:qu[eé] me recomiendas hacer ahora|qu[eé] hago ahora|recomi[eé]ndame qu[eé] hacer)$/i.test(text)) {
    return { kind: "experience-recommend" };
  }
  if (/^(?:qu[eé] priorizar|prioridades(?: recomendadas)?|recomienda prioridades)$/i.test(text)) {
    return { kind: "founder-priorities" };
  }
  if (/^(?:consulta proyectos|estado de proyectos founder|proyectos founder)$/i.test(text)) {
    return { kind: "founder-projects" };
  }
  found = match(
    text,
    /^(?:aprobar|autorizar|autorizo|apruebo|confirmo|approve)\s+(?:la\s+)?(?:misi[oó]n(?:\s+(msn_[a-f0-9]+))?|(msn_[a-f0-9]+))$/i
  );
  if (found) {
    return { kind: "mission-approve", missionId: (found[1] ?? found[2] ?? "").trim() || null };
  }
  found = match(
    text,
    /^(?:cancelar|cancela|detener|det[eé]n|cancel)\s+(?:la\s+)?(?:misi[oó]n(?:\s+(msn_[a-f0-9]+))?|(msn_[a-f0-9]+))$/i
  );
  if (found) {
    return { kind: "mission-cancel", missionId: (found[1] ?? found[2] ?? "").trim() || null };
  }
  found = match(
    text,
    /^(?:(?:estado|resultado|seguimiento|progreso|c[oó]mo va)\s+(?:de\s+)?(?:la\s+)?misi[oó]n|mission status|ver misiones|misiones)(?:\s+(msn_[a-f0-9]+))?$/i
  );
  if (found) {
    return { kind: "mission-status", missionId: (found[1] ?? "").trim() || null };
  }
  found = match(
    text,
    /^(?:(?:encarga(?:r)?|pide|delegar?|lanza(?:r)?)\s+(?:a\s+|en\s+)?(?:founder|un agente|cursor(?:\s+build)?|grok\s+build|codex|ollama)\s+(?:que\s+)?(.+)|(?:nueva\s+)?misi[oó]n\s*:\s*(.+)|mission\s*:\s*(.+)|diagnostica(?:r)?\s+el\s+puente\s+kort[\s/-]founder(?:\s+(.*))?)$/i
  );
  if (found) {
    const rawTarget = text.match(/\b(cursor(?:\s+build)?|grok\s+build|codex|ollama)\b/i)?.[1] ?? "";
    const baseObjective = (
      found[1] ??
      found[2] ??
      found[3] ??
      `Diagnóstico read-only del puente Kort/Founder ${found[4] ?? "en Alv3ga/kort-model"}`
    ).trim();
    const objective =
      rawTarget && !baseObjective.toLowerCase().includes(rawTarget.toLowerCase())
        ? `${baseObjective} (${rawTarget})`
        : baseObjective;
    return { kind: "mission-propose", objective };
  }
  if (/\bfounder\b|\btrabajo autorizado\b/i.test(text)) return { kind: "founder" };
  if (/\bkortia\b/i.test(text)) return { kind: "project", name: "Kortia" };
  if (/^(?:estado de los proyectos|resumen de proyectos|qu[eé] hay pendiente)\b/i.test(text)) return { kind: "summary" };
  if (/^qu[eé] decisi[oó]n est[aá] pendiente$/i.test(text)) return { kind: "pending" };
  return { kind: "chat", text };
}