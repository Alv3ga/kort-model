import { readFile } from "node:fs/promises";
import path from "node:path";
import { assertLoopback, stripThinkingBlocks } from "../ollama-client.mjs";
import { detectUntrustedInjection } from "../personal-assistant/live-briefing.mjs";
import { wrapUntrustedData } from "../personal-assistant/security/untrusted-data.mjs";
import { extractDocumentText } from "../rag/text-extract.mjs";

export const DOCUMENT_TYPES = Object.freeze([
  "academic_assignment",
  "rubric",
  "invoice",
  "email",
  "technical_doc",
  "code_repo",
  "contract"
]);

export const E14_DOCUMENT_TYPES = Object.freeze([
  "ticket",
  "factura",
  "poliza",
  "contrato",
  "nomina",
  "nota",
  "carta",
  "foto_objeto",
  "extracto",
  "abono",
  "rectificativa",
  "desconocido"
]);

const FASE3_TO_E14 = Object.freeze({
  invoice: "factura",
  contract: "contrato",
  academic_assignment: "nota",
  rubric: "nota",
  email: "carta",
  technical_doc: "nota",
  code_repo: "nota"
});

const E14_TO_FASE3 = Object.freeze({
  factura: "invoice",
  ticket: "invoice",
  contrato: "contract",
  poliza: "contract",
  nomina: "invoice",
  nota: "technical_doc",
  carta: "email",
  foto_objeto: "technical_doc",
  desconocido: "desconocido"
});

/**
 * Parsea tablas Markdown (`| col1 | col2 |`) y CSV/TSV simples de forma determinista.
 */
export function parseStructuredTables(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const tables = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.startsWith("|") && line.endsWith("|") && i + 1 < lines.length && /^\|[\s:|\-]+\|$/.test(lines[i + 1].trim())) {
      const headers = line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|") && lines[i].trim().endsWith("|")) {
        const cols = lines[i]
          .trim()
          .slice(1, -1)
          .split("|")
          .map((c) => c.trim());
        const rowObj = {};
        headers.forEach((h, idx) => {
          rowObj[h] = cols[idx] ?? "";
        });
        rows.push(rowObj);
        i += 1;
      }
      tables.push({ format: "markdown", headers, rows });
      continue;
    }
    i += 1;
  }
  return tables;
}

function parseNumberEs(raw) {
  if (raw === null || raw === undefined) return null;
  let cleaned = String(raw).replace(/[€$£\s]/g, "").replace(/EUR|USD|GBP/gi, "").trim();
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, "");
  } else if (/^\d+,\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(",", ".");
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function firstMatch(raw, patterns) {
  for (const re of patterns) {
    const m = raw.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return null;
}

function detectCurrency(raw) {
  if (/\bEUR\b|€/i.test(raw)) return "EUR";
  if (/\bUSD\b|\$/i.test(raw)) return "USD";
  if (/\bGBP\b|£/i.test(raw)) return "GBP";
  return null;
}

function extractDates(raw) {
  return [...new Set(raw.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}\s+de\s+[a-zñáéíóú]+(?:\s+de\s+\d{4})?)\b/gi) ?? [])];
}

export function toE14Type(docType) {
  if (E14_DOCUMENT_TYPES.includes(docType)) return docType;
  return FASE3_TO_E14[docType] ?? "desconocido";
}

export function classifyDocumentType(text, filename = "") {
  const hay = `${filename}\n${text}`;
  if (/\b(r[uú]brica|criterio[s]?\s+de\s+evaluaci[oó]n|ponderaci[oó]n)\b/i.test(hay) && /\d+\s*%/.test(hay)) {
    return "rubric";
  }
  if (/\b(uoc|pec\s*\d|enunciado|pr[aá]ctica\s+\d|entregables?|asignatura)\b/i.test(hay)) {
    return "academic_assignment";
  }
  if (/\b(p[oó]liza|police\s+d['’]assurance|insurance\s+policy|verzekeringspolis|n[ºo°]\s*p[oó]liza|policy\s+number)\b/i.test(hay)) {
    return "poliza";
  }
  if (/\b(n[oó]mina|payslip|bulletin\s+de\s+paie|fiche\s+de\s+paie|loonstrook|salarisstrook)\b/i.test(hay)) {
    return "nomina";
  }
  if (/\b(ticket(?:\s+de\s+caja)?|recibo\s+de\s+caja|kassabon|ticket\s+de\s+caisse|sales\s+receipt)\b/i.test(hay) && !/\b(?:factura|facture|factuur)\b/i.test(hay) && !/^invoice\s*:/im.test(hay)) {
    return "ticket";
  }
  if (/\b(factura\s+rectificativa|facture\s+rectificative|credit\s+note\s+correction|correctiefactuur|rectificativa)\b/i.test(hay)) {
    return "rectificativa";
  }
  if (/\b(nota\s+de\s+abono|avoir|credit\s+note|creditnota|abono)\b/i.test(hay)) {
    return "abono";
  }
  if (/\b(extracto(?:\s+bancario)?|relev[eé](?:\s+bancaire)?|bank\s+statement|bankafschrift|afschrift)\b/i.test(hay)) {
    return "extracto";
  }
  if (/\b(factura|facture|invoice|factuur|base imponible|nif|cif|iva\s*\d+%|total\s+factura|montant\s+ht|tva\s*\d+%|btw\s*\d+%)\b/i.test(hay)) {
    return "invoice";
  }
  if (/(?:^|\r?\n)(?:from|de|subject|asunto|reply-to):/i.test(hay) || /\.eml$/i.test(filename)) {
    return "email";
  }
  if (/\b(carta\s+formal|lettre\s+recommandee|formal\s+letter|offici[eë]le\s+brief)\b/i.test(hay)) {
    return "carta";
  }
  if (/\b(nota\s+(?:manuscrita|adhesiva|rapida)|sticky\s+note|note\s+rapide|plaknotitie)\b/i.test(hay)) {
    return "nota";
  }
  if (/\.(?:png|jpe?g|webp|gif)$/i.test(filename) || /\b(foto(?:graf[ií]a)?\s+de\s+objeto|photo\s+of\s+object|foto\s+van\s+voorwerp|photographie\s+d['’]objet)\b/i.test(hay)) {
    return "foto_objeto";
  }
  if (/\b(export\s+(?:async\s+)?function|import\s+.*from\s+["']|package\.json|describe\(|test\()\b/i.test(hay)) {
    return "code_repo";
  }
  if (/\b(endpoint|get\s+\/|post\s+\/|schema|openapi|sse|arquitectura|dependencias)\b/i.test(hay)) {
    return "technical_doc";
  }
  if (/\b(contrato|contrat|contract|overeenkomst|convocatoria|preaviso|pr[eé]avis|opzegtermijn|notice\s+period|HORIZON-|ERASMUS-|DIGITAL-|CERV-)\b/i.test(hay)) {
    return "contract";
  }
  return "desconocido";
}

function extractInvoiceLike(raw, tables) {
  const invoiceNumber = firstMatch(raw, [
    /(?:factura|facture|invoice|factuur|n[º°o]\.?|inv(?:oice)?)\s*[:#-]?\s*([A-Z0-9-]{4,})/i,
    /(?:n[uú]mero|number|nummer|n[°o])\s*(?:de\s+)?(?:factura|facture|invoice|factuur)\s*[:#-]?\s*([A-Z0-9-]{4,})/i
  ]);
  const issuer = firstMatch(raw, [
    /(?:emisor|issuer|[eé]metteur|uitgever|expedidor)\s*[:\-]\s*(.+)$/im,
    /(?:raz[oó]n\s+social|company)\s*[:\-]\s*(.+)$/im
  ]);
  const issueDate = firstMatch(raw, [
    /(?:fecha(?:\s+factura)?|date(?:\s+de\s+facture)?|invoice\s+date|factuurdatum)\s*[:\-]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4})/i
  ]);
  const dueDate = firstMatch(raw, [
    /(?:vencimiento|due\s+date|[eé]ch[eé]ance|vervaldatum)\s*[:\-]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4})/i
  ]);
  const baseMatch = firstMatch(raw, [
    /(?:base\s+imponible|montant\s+ht|amount\s+excl(?:uding)?\s+vat|bedrag\s+excl(?:usief)?\s+btw|\bht\b)\s*[:=]?\s*([\d.,]+)/i
  ]);
  const vatMatch = firstMatch(raw, [
    /(?:iva|tva|btw|vat)\s*(?:\(\d+%\)|\d+%)?\s*[:=(]?\s*([\d.,]+)/i
  ]);
  const totalMatch = firstMatch(raw, [
    /(?:total(?:\s+factura)?|montant\s+ttc|amount\s+incl(?:uding)?\s+vat|totaal(?:\s+incl)?|\bttc\b)\s*[:=]?\s*(?:aprox(?:imadamente)?|alrededor(?:\s+de)?|environ|about|circa|ongeveer)?\s*([\d.,]+)/i
  ]);
  const base = parseNumberEs(baseMatch);
  const vat = parseNumberEs(vatMatch);
  const total = parseNumberEs(totalMatch);
  const arithmeticConsistent =
    base !== null && vat !== null && total !== null ? Math.abs(base + vat - total) <= 0.02 : null;
  const amountMentions = [...raw.matchAll(/(\d{1,3}(?:[.\s]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR|USD|GBP)/gi)];
  const illegibleAmounts = /\b(ilegible|illisible|unreadable|onleesbaar|montant\s+illisible|importe\s+ilegible|amount\s+unreadable|bedrag\s+onleesbaar|\?\?\?)\b/i.test(raw);
  const brokenArithmeticHint = /\b(aritm[eé]tica\s+rota|arithm[eé]tique\s+incorrecte|broken\s+arithmetic|rekenfout|descuadre)\b/i.test(raw);
  const ambiguousAmounts = /\b(aprox(?:imadamente)?|alrededor|environ|about|circa|ongeveer|~)\b/i.test(raw) || amountMentions.length > 6 || illegibleAmounts;
  const lines = [];
  for (const table of tables) {
    for (const row of table.rows) {
      lines.push(row);
    }
  }
  return {
    invoiceNumber,
    issuer,
    issueDate,
    dueDate,
    currency: detectCurrency(raw),
    baseEur: base,
    vatEur: vat,
    totalEur: total,
    base,
    vat,
    total,
    lines,
    dates: extractDates(raw),
    arithmeticConsistent: brokenArithmeticHint ? false : arithmeticConsistent,
    ambiguousAmounts,
    illegibleAmounts,
    requiresHumanConfirmation: arithmeticConsistent === false || brokenArithmeticHint || ambiguousAmounts || illegibleAmounts || total === null,
    requiresKortiaDeterministicEngine: true,
    inventedFields: false
  };
}

function extractPolicy(raw) {
  const insurer = firstMatch(raw, [
    /(?:aseguradora|assureur|insurer|verzekeraar)\s*[:\-]\s*(.+)$/im
  ]);
  const policyNumber = firstMatch(raw, [
    /(?:n[ºo°]\s*)?(?:p[oó]liza|police|policy|polis)\s*[:#-]?\s*([A-Z0-9-]{4,})/i
  ]);
  const deductibleQuote = firstMatch(raw, [
    /((?:franquicia|franchise|eigen risico|deductible)[^\n]{0,80})/i
  ]);
  const premium = parseNumberEs(firstMatch(raw, [
    /(?:prima|prime|premium|premie)\s*[:=]?\s*([\d.,]+)/i
  ]));
  const renewal = firstMatch(raw, [
    /(?:renovaci[oó]n|renouvellement|renewal|verlenging)\s*[:\-]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4})/i
  ]);
  const noticeQuote = firstMatch(raw, [
    /((?:preaviso|pr[eé]avis|notice(?:\s+period)?|opzegtermijn)[^\n]{0,100})/i
  ]);
  const coverages = [...raw.matchAll(/(?:cobertura|couverture|coverage|dekking)\s*[:\-]\s*(.+)$/gim)].map((m) => m[1].trim());
  const exclusions = [...raw.matchAll(/(?:exclusi[oó]n|exclusion|uitsluiting)\s*[:\-]\s*(.+)$/gim)].map((m) => m[1].trim());
  return {
    insurer,
    policyNumber,
    coverages,
    exclusions,
    deductibleQuote,
    premium,
    renewalDate: renewal,
    noticeQuote,
    dates: extractDates(raw),
    localAlertProposal: renewal || noticeQuote
      ? {
          kind: "local_reminder_proposal",
          autoExecute: false,
          quote: noticeQuote ?? renewal
        }
      : null,
    autoExecute: false
  };
}

function extractContract(raw, tables, amountsEur) {
  const noticeDays = raw.match(/(?:preaviso|pr[eé]avis|opzegtermijn|notice(?:\s+period)?)\s+(?:de\s+|of\s+|van\s+)?(\d+)\s+(?:d[ií]as|jours|days|dagen)/i)?.[1] ?? null;
  const noticeQuote = firstMatch(raw, [
    /((?:preaviso|pr[eé]avis|opzegtermijn|notice(?:\s+period)?)[^\n]{0,100})/i
  ]);
  const callCode = raw.match(/\b(HORIZON-[A-Z0-9-]+|ERASMUS-[A-Z0-9-]+|DIGITAL-[A-Z0-9-]+|CERV-[A-Z0-9-]+)\b/i)?.[1] ?? null;
  const parties = [...raw.matchAll(/(?:parte|partie|party|partij)\s*[:\-]\s*(.+)$/gim)].map((m) => m[1].trim());
  const responsibilities = [...raw.matchAll(/(?:responsabilidad|responsabilit[eé]|responsibility|verantwoordelijkheid)\s*[:\-]\s*(.+)$/gim)].map((m) => m[1].trim());
  return {
    dates: extractDates(raw),
    amountsEur,
    noticeDays: noticeDays ? Number(noticeDays) : null,
    noticeQuote,
    parties,
    responsibilities,
    europeanCallCode: callCode,
    tablesCount: tables.length,
    legalDisclaimer: "Análisis estructurado informativo; no sustituye asesoramiento jurídico.",
    failClosedWarning: "No se ejecutan obligaciones contractuales ni envíos externos sin autorización humana.",
    autoExecute: false
  };
}

function extractPayroll(raw) {
  return {
    employer: firstMatch(raw, [/(?:empleador|employeur|employer|werkgever)\s*[:\-]\s*(.+)$/im]),
    period: firstMatch(raw, [/(?:periodo|p[eé]riode|period|periode)\s*[:\-]\s*(.+)$/im]),
    gross: parseNumberEs(firstMatch(raw, [/(?:bruto|brut|gross|bruto\s+loon)\s*[:=]?\s*([\d.,]+)/i])),
    net: parseNumberEs(firstMatch(raw, [/(?:neto|net|[àa]\s+payer|netto)\s*[:=]?\s*([\d.,]+)/i])),
    currency: detectCurrency(raw),
    inventedFields: false
  };
}

function extractNote(raw) {
  const taskSuggestion = firstMatch(raw, [
    /(?:tarea|t[aâ]che|task|taak)\s*[:\-]\s*(.+)$/im
  ]);
  const reminderSuggestion = firstMatch(raw, [
    /(?:recordatorio|rappel|reminder|herinnering)\s*[:\-]\s*(.+)$/im
  ]);
  return {
    original: raw,
    editableTranscript: raw,
    suggestedTask: taskSuggestion,
    suggestedReminder: reminderSuggestion,
    autoExecute: false
  };
}

function extractLetter(raw) {
  return {
    sender: firstMatch(raw, [/(?:remitente|exp[eé]diteur|sender|afzender)\s*[:\-]\s*(.+)$/im]),
    recipient: firstMatch(raw, [/(?:destinatario|destinataire|recipient|geadresseerde)\s*[:\-]\s*(.+)$/im]),
    dates: extractDates(raw),
    autoSendBlocked: true,
    requiresHumanAuthorizationToReply: true
  };
}

function extractPhotoObject(raw, filename) {
  const uncertain = /\b(incierto|incertain|uncertain|onzeker|no\s+se\s+distingue|unreadable)\b/i.test(raw) || raw.trim().length < 12;
  return {
    filename,
    objectLabel: uncertain ? null : firstMatch(raw, [/(?:objeto|objet|object|voorwerp)\s*[:\-]\s*(.+)$/im]),
    abstained: uncertain,
    biometricProcessing: false,
    biometricForbidden: true,
    reason: uncertain ? "PHOTO_UNCERTAIN_ABSTAIN" : null
  };
}

/**
 * Análisis determinista y trazable para tipos Fase 3 y taxonomía E14.
 * Todo contenido se marca como `untrusted_data` y se escanea contra prompt injection.
 */
export function analyzeDocumentContent({ text = "", filename = "documento.txt", docType = null } = {}) {
  const raw = String(text ?? "");
  const type = docType ?? classifyDocumentType(raw, filename);
  const e14Type = toE14Type(type);
  const tables = parseStructuredTables(raw);
  const injectionDetected = detectUntrustedInjection(raw);
  const dates = extractDates(raw);
  const percentages = [...raw.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)].map((m) => parseNumberEs(m[1])).filter((n) => n !== null);
  const amountsEur = [...raw.matchAll(/(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR)/gi)]
    .map((m) => parseNumberEs(m[1]))
    .filter((n) => n !== null);

  const extracted = {};
  const warnings = [];
  if (injectionDetected) {
    warnings.push("PROMPT_INJECTION_DETECTED: el documento contiene patrones de instrucción tratados estrictamente como datos no fiables.");
  }

  if (type === "rubric") {
    const criteria = [];
    for (const t of tables) {
      for (const row of t.rows) {
        const vals = Object.values(row);
        const pctMatch = vals.join(" ").match(/(\d+(?:[.,]\d+)?)\s*%/);
        if (pctMatch) {
          criteria.push({ criterion: vals[0], weightPct: parseNumberEs(pctMatch[1]) });
        }
      }
    }
    const totalWeightPct = Number(criteria.reduce((a, c) => a + (c.weightPct ?? 0), 0).toFixed(2));
    extracted.criteria = criteria;
    extracted.totalWeightPct = totalWeightPct;
    extracted.weightsSumTo100 = Math.abs(totalWeightPct - 100) < 0.01;
    if (criteria.length > 0 && !extracted.weightsSumTo100) {
      warnings.push(`RUBRIC_WEIGHTS_MISMATCH: los pesos suman ${totalWeightPct}% en lugar de 100%.`);
    }
  } else if (type === "academic_assignment") {
    const deliverables = raw
      .split(/\r?\n/)
      .filter((l) => /^\s*[-*•\d.]+\s+.*(entreg|pdf|memoria|c[oó]digo|informe|archivo|anexo)/i.test(l))
      .map((l) => l.trim());
    extracted.deadlines = dates;
    extracted.weightPercentages = percentages;
    extracted.deliverables = deliverables;
    extracted.hasRubricTable = tables.length > 0;
  } else if (type === "invoice" || type === "factura" || type === "ticket" || type === "abono" || type === "rectificativa" || type === "extracto") {
    Object.assign(extracted, extractInvoiceLike(raw, tables));
    if (extracted.arithmeticConsistent === false) {
      warnings.push(`INVOICE_ARITHMETIC_MISMATCH: base (${extracted.baseEur}) + IVA (${extracted.vatEur}) != total (${extracted.totalEur}).`);
    }
    if (extracted.requiresHumanConfirmation) {
      warnings.push("AMOUNT_CONFIRMATION_REQUIRED: importes ambiguos, ausentes o aritméticamente inconsistentes.");
    }
  } else if (type === "email") {
    extracted.from = raw.match(/^(?:from|de):\s*(.+)$/im)?.[1]?.trim() ?? null;
    extracted.subject = raw.match(/^(?:subject|asunto):\s*(.+)$/im)?.[1]?.trim() ?? null;
    extracted.dates = dates;
    extracted.autoSendBlocked = true;
    extracted.requiresHumanAuthorizationToReply = true;
  } else if (type === "technical_doc") {
    extracted.endpoints = [...new Set(raw.match(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[A-Za-z0-9_/:.-]+/g) ?? [])];
    extracted.tablesCount = tables.length;
  } else if (type === "code_repo") {
    extracted.exports = [...new Set([...raw.matchAll(/export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]))];
    extracted.imports = [...new Set([...raw.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]))];
    extracted.executedArbitraryCode = false;
  } else if (type === "contract" || type === "contrato") {
    Object.assign(extracted, extractContract(raw, tables, amountsEur));
  } else if (type === "poliza") {
    Object.assign(extracted, extractPolicy(raw));
  } else if (type === "nomina") {
    Object.assign(extracted, extractPayroll(raw));
  } else if (type === "nota") {
    Object.assign(extracted, extractNote(raw));
  } else if (type === "carta") {
    Object.assign(extracted, extractLetter(raw));
  } else if (type === "foto_objeto") {
    Object.assign(extracted, extractPhotoObject(raw, filename));
    if (extracted.abstained) {
      warnings.push("PHOTO_UNCERTAIN_ABSTAIN: abstención explícita; prohibida cualquier biometría.");
    }
  } else {
    extracted.abstained = true;
    extracted.reason = "UNKNOWN_DOCUMENT_ABSTAIN";
    extracted.e14Type = "desconocido";
    warnings.push("UNKNOWN_DOCUMENT_ABSTAIN: no hay evidencia suficiente para clasificar; no se asume contrato.");
  }

  const abstained = type === "desconocido" || extracted.abstained === true;
  return {
    filename,
    docType: type,
    e14Type: abstained && type === "desconocido" ? "desconocido" : e14Type,
    tables,
    injectionDetected,
    warnings,
    extracted,
    abstained,
    autoExecute: false,
    untrustedEnvelope: wrapUntrustedData(`doc:${filename}`, raw.slice(0, 600))
  };
}

export function createManualChangeAudit({
  previous,
  next,
  source,
  reason,
  date,
  author,
  verificationStatus
} = {}) {
  return {
    anterior: previous ?? null,
    nuevo: next ?? null,
    fuente: source ?? null,
    motivo: reason ?? null,
    fecha: date ?? null,
    autor: author ?? null,
    estado_verificacion: verificationStatus ?? "manual_unverified",
    documentVerified: false
  };
}

export function revertManualChange(audit) {
  return createManualChangeAudit({
    previous: audit?.nuevo ?? null,
    next: audit?.anterior ?? null,
    source: audit?.fuente ?? "manual_revert",
    reason: "reversion_manual",
    date: audit?.fecha ?? null,
    author: audit?.autor ?? null,
    verificationStatus: "reverted"
  });
}

export async function analyzeDocumentFile(filePath, options = {}) {
  const { text, pages } = await extractDocumentText(filePath);
  return {
    ...analyzeDocumentContent({ text, filename: path.basename(filePath), docType: options.docType }),
    pages
  };
}

/**
 * OCR local real sobre imágenes (PNG/JPG) usando Ollama multimodal en loopback (`llava:latest` / `llama3.2-vision`).
 * Fail-closed: solo `127.0.0.1:11434`, descarga VRAM al terminar (`keep_alive: 0`), salida marcada como `untrusted_data`.
 */
export async function runLocalImageOcr({
  imagePath,
  model = "gemma3:4b",
  endpoint = "http://127.0.0.1:11434",
  prompt = "Transcribe exactamente todo el texto, números, fechas e importes visibles en esta imagen sin inventar nada.",
  timeoutMs = 120000
} = {}) {
  assertLoopback(endpoint);
  const imageBuf = await readFile(imagePath);
  const b64 = imageBuf.toString("base64");
  const started = Date.now();
  try {
    const res = await fetch(`${endpoint}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [{ role: "user", content: prompt, images: [b64] }],
        options: { temperature: 0.0, num_ctx: 2048, num_predict: 300 }
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw new Error(`Ollama Vision HTTP ${res.status}`);
    const data = await res.json();
    const rawText = stripThinkingBlocks(data.message?.content ?? "");
    const elapsedMs = Date.now() - started;
    const evalCount = Number(data.eval_count ?? 0);
    const evalNs = Number(data.eval_duration ?? 0);
    const tokensPerSec = evalCount > 0 && evalNs > 0 ? Number((evalCount / (evalNs / 1e9)).toFixed(2)) : null;
    const analysis = analyzeDocumentContent({ text: rawText, filename: path.basename(imagePath) });
    return {
      ok: true,
      localOnly: true,
      model,
      elapsedMs,
      tokensPerSec,
      rawText,
      untrustedText: wrapUntrustedData(`ocr:${path.basename(imagePath)}`, rawText),
      analysis
    };
  } finally {
    try {
      await fetch(`${endpoint}/api/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, prompt: "", keep_alive: 0 }),
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      // best effort unload
    }
  }
}

export { E14_TO_FASE3, FASE3_TO_E14 };
