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

  if (/^(?:av[ií]same|recu[eé]rdame|pon(?:me)? un recordatorio|crea(?:me)? un aviso)\b/i.test(text)) {
    return { kind: "remind" };
  }
  if (/^(?:borra|elimina|env[ií]a|manda)\b.*\b(?:correos?|emails?|gmail)\b/i.test(text)) {
    return { kind: "external" };
  }
  for (const pattern of FINANCE_PATTERNS) {
    if (pattern.test(text)) return { kind: "finance" };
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
  if (/\bfounder\b|\btrabajo autorizado\b/i.test(text)) return { kind: "founder" };
  if (/\bkortia\b/i.test(text)) return { kind: "project", name: "Kortia" };
  if (/^(?:estado de los proyectos|resumen de proyectos|qu[eé] hay pendiente)\b/i.test(text)) return { kind: "summary" };
  if (/^qu[eé] decisi[oó]n est[aá] pendiente$/i.test(text)) return { kind: "pending" };
  return { kind: "chat", text };
}