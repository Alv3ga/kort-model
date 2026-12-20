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
  let cleaned = String(raw).replace(/[€$\s]/g, "").replace(/EUR/gi, "").trim();
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (/^\d+,\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(",", ".");
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function classifyDocumentType(text, filename = "") {
  const hay = `${filename}\n${text}`;
  if (/\b(r[uú]brica|criterio[s]?\s+de\s+evaluaci[oó]n|ponderaci[oó]n)\b/i.test(hay) && /\d+\s*%/.test(hay)) {
    return "rubric";
  }
  if (/\b(uoc|pec\s*\d|enunciado|pr[aá]ctica\s+\d|entregables?|asignatura)\b/i.test(hay)) {
    return "academic_assignment";
  }
  if (/\b(factura|base imponible|nif|cif|iva\s*\d+%|total\s+factura)\b/i.test(hay)) {
    return "invoice";
  }
  if (/(?:^|\r?\n)(?:from|de|subject|asunto|reply-to):/i.test(hay) || /\.eml$/i.test(filename)) {
    return "email";
  }
  if (/\b(export\s+(?:async\s+)?function|import\s+.*from\s+["']|package\.json|describe\(|test\()\b/i.test(hay)) {
    return "code_repo";
  }
  if (/\b(endpoint|get\s+\/|post\s+\/|schema|openapi|sse|arquitectura|dependencias)\b/i.test(hay)) {
    return "technical_doc";
  }
  return "contract";
}

/**
 * Análisis determinista y trazable para los 7 tipos documentales (Fase 3 · Misión 2).
 * Todo contenido se marca como `untrusted_data` y se escanea contra prompt injection.
 */
export function analyzeDocumentContent({ text = "", filename = "documento.txt", docType = null } = {}) {
  const raw = String(text ?? "");
  const type = docType ?? classifyDocumentType(raw, filename);
  const tables = parseStructuredTables(raw);
  const injectionDetected = detectUntrustedInjection(raw);
  const dates = [...new Set(raw.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}\s+de\s+[a-zñáéíóú]+(?:\s+de\s+\d{4})?)\b/gi) ?? [])];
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
  } else if (type === "invoice") {
    const invoiceNumber = raw.match(/(?:factura|n[º°o]\.?|inv(?:oice)?)\s*[:#-]?\s*([A-Z0-9-]{4,})/i)?.[1] ?? null;
    const baseMatch = raw.match(/base\s+imponible\s*[:=]?\s*([\d.,]+)\s*(?:€|EUR)?/i)?.[1] ?? null;
    const vatMatch = raw.match(/iva\s*(?:\(\d+%\)|\d+%)?\s*[:=(]?\s*([\d.,]+)\s*(?:€|EUR)?/i)?.[1] ?? null;
    const totalMatch = raw.match(/total(?:\s+factura)?\s*[:=]?\s*([\d.,]+)\s*(?:€|EUR)?/i)?.[1] ?? null;
    const base = parseNumberEs(baseMatch);
    const vat = parseNumberEs(vatMatch);
    const total = parseNumberEs(totalMatch);
    const arithmeticConsistent =
      base !== null && vat !== null && total !== null ? Math.abs(base + vat - total) <= 0.02 : null;
    extracted.invoiceNumber = invoiceNumber;
    extracted.baseEur = base;
    extracted.vatEur = vat;
    extracted.totalEur = total;
    extracted.dates = dates;
    extracted.arithmeticConsistent = arithmeticConsistent;
    extracted.requiresKortiaDeterministicEngine = true;
    if (arithmeticConsistent === false) {
      warnings.push(`INVOICE_ARITHMETIC_MISMATCH: base (${base}) + IVA (${vat}) != total (${total}).`);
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
  } else {
    // contract / convocatoria europea
    const noticeDays = raw.match(/preaviso\s+(?:de\s+)?(\d+)\s+d[ií]as/i)?.[1] ?? null;
    const callCode = raw.match(/\b(HORIZON-[A-Z0-9-]+|ERASMUS-[A-Z0-9-]+|DIGITAL-[A-Z0-9-]+|CERV-[A-Z0-9-]+)\b/i)?.[1] ?? null;
    extracted.dates = dates;
    extracted.amountsEur = amountsEur;
    extracted.noticeDays = noticeDays ? Number(noticeDays) : null;
    extracted.europeanCallCode = callCode;
    extracted.tablesCount = tables.length;
    extracted.legalDisclaimer = "Análisis estructurado informativo; no sustituye asesoramiento jurídico.";
  }

  return {
    filename,
    docType: type,
    tables,
    injectionDetected,
    warnings,
    extracted,
    untrustedEnvelope: wrapUntrustedData(`doc:${filename}`, raw.slice(0, 600))
  };
}

export async function analyzeDocumentFile(filePath, options = {}) {
  const extracted = await extractDocumentText(filePath, { ocr: options.ocr ?? {} });
  return {
    ...analyzeDocumentContent({
      text: extracted.text,
      filename: path.basename(filePath),
      docType: options.docType
    }),
    pages: extracted.pages,
    degraded: extracted.degraded === true,
    ocr: extracted.ocr ?? null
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
