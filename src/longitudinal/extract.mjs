import { CLAIM_KINDS } from "./constants.mjs";

const HYPOTHESIS_MARKERS =
  /\b(creo que|quiz[aá]s?|tal vez|puede que|sospecho que|me parece que|es posible que)\b/i;

const CHANGE_MARKERS =
  /\b(ahora|he cambiado|cambi[eé]|me he mudado|me mud[eé]|ya no|dej[eé]|empec[eé]|ha nacido|hemos tenido|he comprado|nuevo trabajo|nueva ciudad)\b/i;

const CONTINUITY_MARKERS = /\b(sigo|todav[ií]a|aún|aun|contin[uú]o)\b/i;

function clean(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .replace(/[.,;:]+$/u, "")
    .trim();
}

function titleCasePlace(value) {
  const text = clean(value);
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function kindFromText(text, fallback = "fact") {
  if (HYPOTHESIS_MARKERS.test(text)) return "hypothesis";
  return fallback;
}

function confidenceFor(kind, text) {
  if (kind === "hypothesis") return 0.45;
  if (kind === "inference") return 0.62;
  if (HYPOTHESIS_MARKERS.test(text)) return 0.45;
  return 0.92;
}

function claim({ kind, topic, subject, value, text, eventType = null, slot = null }) {
  const resolvedKind = CLAIM_KINDS.includes(kind) ? kind : "fact";
  return {
    kind: resolvedKind,
    topic,
    subject,
    slot: slot ?? subject,
    value: clean(value),
    confidence: confidenceFor(resolvedKind, text),
    eventType,
    change: CHANGE_MARKERS.test(text) && !CONTINUITY_MARKERS.test(text),
    continuity: CONTINUITY_MARKERS.test(text)
  };
}

function pushUnique(list, item) {
  if (!item?.value) return;
  const key = `${item.subject}::${item.value.toLowerCase()}::${item.kind}`;
  if (list.some((entry) => `${entry.subject}::${entry.value.toLowerCase()}::${entry.kind}` === key)) {
    return;
  }
  list.push(item);
}

/**
 * Extrae afirmaciones conversacionales sin formularios rígidos.
 * Solo clasifica lo que el texto declara; no inventa valores.
 */
export function extractClaims(text) {
  const source = String(text ?? "").trim();
  if (!source) return [];
  const kind = kindFromText(source, "fact");
  const claims = [];

  const jobNow = source.match(
    /(?:ahora\s+)?trabajo en\s+([^.,;]+?)(?:\s+como\s+([^.,;]+))?(?:[.,;]|$)/i
  );
  const jobStill = source.match(/sigo trabajando en\s+([^.,;]+)/i);
  const jobChange = source.match(
    /(?:he cambiado de trabajo|cambi[eé] de trabajo|nuevo trabajo)[:.]?\s*(?:ahora\s+)?(?:trabajo en\s+)?([^.,;]+)?/i
  );
  if (jobStill) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "trabajo",
        subject: "empleo.empleador",
        value: jobStill[1],
        text: source,
        eventType: null
      })
    );
  } else if (jobNow) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "trabajo",
        subject: "empleo.empleador",
        value: jobNow[1],
        text: source,
        eventType: CHANGE_MARKERS.test(source) || jobChange ? "cambio_laboral" : null
      })
    );
    if (jobNow[2]) {
      pushUnique(
        claims,
        claim({
          kind,
          topic: "trabajo",
          subject: "empleo.puesto",
          value: jobNow[2],
          text: source,
          eventType: CHANGE_MARKERS.test(source) ? "cambio_laboral" : null
        })
      );
    }
  } else if (jobChange?.[1] && !/^(y|ahora)$/i.test(jobChange[1].trim())) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "trabajo",
        subject: "empleo.empleador",
        value: jobChange[1].replace(/^ahora trabajo en\s+/i, ""),
        text: source,
        eventType: "cambio_laboral"
      })
    );
  }

  const role = source.match(/\bcomo\s+(analista|ingenier[oa]|t[eé]cnic[oa]|responsable|gerente)(?:\s+[^.,;]+)?/i);
  if (role && !claims.some((item) => item.subject === "empleo.puesto")) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "trabajo",
        subject: "empleo.puesto",
        value: role[0].replace(/^como\s+/i, ""),
        text: source
      })
    );
  }

  const moved = source.match(/me he mudado a\s+([^.,;]+)/i) || source.match(/me mud[eé] a\s+([^.,;]+)/i);
  const lives = source.match(/vivo(?:\s+de alquiler)? en\s+([^.,;]+)/i);
  if (moved) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "residencia",
        subject: "residencia.ciudad",
        value: titleCasePlace(moved[1]),
        text: source,
        eventType: "mudanza"
      })
    );
  } else if (lives) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "residencia",
        subject: "residencia.ciudad",
        value: titleCasePlace(lives[1]),
        text: source,
        eventType: CHANGE_MARKERS.test(source) ? "mudanza" : null
      })
    );
  }

  if (/vivo de alquiler/i.test(source) || /de alquiler en/i.test(source)) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "vivienda",
        subject: "vivienda.regimen",
        value: "alquiler",
        text: source
      })
    );
  }

  const bought = source.match(
    /he comprado\s+(?:un |una )?(piso|vivienda|casa|apartamento)(?:\s+en\s+([^.,;]+))?/i
  );
  if (bought) {
    const place = bought[2] ? ` en ${titleCasePlace(bought[2])}` : "";
    pushUnique(
      claims,
      claim({
        kind,
        topic: "vivienda",
        subject: "vivienda.regimen",
        value: `propiedad${place}`,
        text: source,
        eventType: "adquisicion_vivienda"
      })
    );
    pushUnique(
      claims,
      claim({
        kind,
        topic: "vivienda",
        subject: "vivienda.adquirida",
        value: `${bought[1]}${place}`.trim(),
        text: source,
        eventType: "adquisicion_vivienda"
      })
    );
  }

  const birth = source.match(/ha nacido mi (hijo|hija)(?:\s+([A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ-]+))?/i)
    || source.match(/hemos tenido un[oa]?\s+(hijo|hija)(?:\s+([A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ-]+))?/i);
  if (birth) {
    const label = birth[2] ? `${birth[1]} ${birth[2]}` : birth[1];
    pushUnique(
      claims,
      claim({
        kind,
        topic: "familia",
        subject: "familia.descendencia",
        value: label,
        text: source,
        eventType: "nacimiento"
      })
    );
  }

  const income = source.match(/mis ingresos han\s+(subido|bajado|cambiado)/i);
  if (income) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "economia",
        subject: "economia.ingresos",
        value: `ingresos ${income[1]}`,
        text: source,
        eventType: "cambio_economico"
      })
    );
  }

  const salary = source.match(/mi sueldo(?: neto)? es(?: de)?\s+([^.,;]+)/i);
  if (salary) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "economia",
        subject: "economia.ingresos",
        value: clean(salary[1]),
        text: source,
        eventType: CHANGE_MARKERS.test(source) ? "cambio_economico" : null
      })
    );
  }

  const tax = source.match(/tributo(?:\s+como|\s+con)?\s+([^.,;]+)/i)
    || source.match(/r[eé]gimen fiscal[:\s]+([^.,;]+)/i);
  if (tax) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "economia",
        subject: "economia.regimen_fiscal",
        value: clean(tax[1]),
        text: source,
        eventType: "cambio_economico"
      })
    );
  }

  const obligation = source.match(/tengo la obligaci[oó]n de\s+([^.,;]+)/i)
    || source.match(/debo\s+(presentar\s+[^.,;]+)/i);
  if (obligation) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "obligaciones",
        subject: "obligaciones.vigente",
        value: clean(obligation[1]),
        text: source,
        eventType: "obligacion"
      })
    );
  }

  const goal = source.match(/mi objetivo es\s+([^.,;]+)/i);
  if (goal) {
    pushUnique(
      claims,
      claim({
        kind,
        topic: "objetivos",
        subject: "objetivos.principal",
        value: clean(goal[1]),
        text: source,
        eventType: "objetivo"
      })
    );
  }

  const maybeMove = source.match(
    /(?:podr[ií]a|quiz[aá]s?|tal vez)\s+cambiar de ciudad(?:\s+el año que viene)?/i
  );
  if (maybeMove && !claims.some((item) => item.subject === "residencia.ciudad")) {
    pushUnique(
      claims,
      claim({
        kind: "hypothesis",
        topic: "residencia",
        subject: "residencia.cambio_posible",
        value: "posible cambio de ciudad",
        text: source
      })
    );
  }

  return claims;
}

export function looksLikeLifeChange(text) {
  return CHANGE_MARKERS.test(String(text ?? "")) && !CONTINUITY_MARKERS.test(String(text ?? ""));
}

export function looksLikeHypothesis(text) {
  return HYPOTHESIS_MARKERS.test(String(text ?? ""));
}

export function normalizeValue(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
