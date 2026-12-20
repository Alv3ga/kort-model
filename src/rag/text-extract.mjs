import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { assertSafeExtension } from "./path-security.mjs";
import { runOcrHook } from "./ocr-hook.mjs";
import { extractXmlText, readZipEntries } from "./zip-xml.mjs";

const TEXT_EXTS = new Set([
  ".txt",
  ".md",
  ".csv",
  ".json",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".py",
  ".html",
  ".css",
  ".yml",
  ".yaml"
]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"]);

export function isOcrImagePath(filePath) {
  const lower = String(filePath ?? "").toLowerCase();
  return [...IMAGE_EXTS].some((ext) => lower.endsWith(ext));
}

/**
 * Extracción local sin red: texto, Markdown, código, PDF, Word, Excel/CSV y hook OCR.
 */

export async function extractDocumentText(absolutePath, options = {}) {
  if (isOcrImagePath(absolutePath)) {
    const ocr = await runOcrHook(absolutePath, options.ocr ?? {});
    return {
      text: ocr.text || "[ocr-no-disponible]",
      pages: [{ page: 1, section: "ocr" }],
      degraded: ocr.degraded || !ocr.text,
      ocr: ocr.ocr
    };
  }
  const ext = assertSafeExtension(absolutePath);
  if (TEXT_EXTS.has(ext)) {
    const buf = await readFile(absolutePath);
    const section =
      ext === ".md" ? "markdown" : ext === ".csv" ? "csv" : ext === ".txt" ? "text" : "code";
    return { text: buf.toString("utf8"), pages: [{ page: 1, section }], degraded: false };
  }
  if (ext === ".pdf") {
    const buf = await readFile(absolutePath);
    const extracted = extractPdfText(buf);
    if (extracted.text && extracted.text !== "[pdf-sin-texto-extraíble]") {
      return { ...extracted, degraded: false };
    }
    const ocr = await runOcrHook(absolutePath, options.ocr ?? {});
    if (ocr.degraded) {
      return {
        text: "[pdf-sin-texto-extraíble]",
        pages: [{ page: 1, section: "pdf" }],
        degraded: true,
        ocr: ocr.ocr
      };
    }
    return {
      text: ocr.text || "[pdf-sin-texto-extraíble]",
      pages: [{ page: 1, section: "pdf-ocr" }],
      degraded: !ocr.text,
      ocr: ocr.ocr
    };
  }
  if (ext === ".docx") {
    return extractDocx(await readFile(absolutePath));
  }
  if (ext === ".xlsx") {
    return extractXlsx(await readFile(absolutePath));
  }
  if (IMAGE_EXTS.has(ext)) {
    const ocr = await runOcrHook(absolutePath, options.ocr ?? {});
    return {
      text: ocr.text || "[ocr-no-disponible]",
      pages: [{ page: 1, section: "ocr" }],
      degraded: ocr.degraded || !ocr.text,
      ocr: ocr.ocr
    };
  }
  throw new Error("Tipo no soportado");
}

function extractDocx(buffer) {
  const entries = readZipEntries(buffer);
  const xml = entries.get("word/document.xml");
  if (!xml) {
    return { text: "[docx-sin-texto-extraíble]", pages: [{ page: 1, section: "docx" }], degraded: true };
  }
  const text = extractXmlText(xml.toString("utf8"));
  return { text: text || "[docx-sin-texto-extraíble]", pages: [{ page: 1, section: "docx" }], degraded: !text };
}

function extractXlsx(buffer) {
  const entries = readZipEntries(buffer);
  const shared = entries.get("xl/sharedStrings.xml");
  const sheet = entries.get("xl/worksheets/sheet1.xml") ?? [...entries.entries()].find(([name]) => name.startsWith("xl/worksheets/sheet"))?.[1];
  const parts = [];
  if (shared) parts.push(extractXmlText(shared.toString("utf8")));
  if (sheet) parts.push(extractXmlText(sheet.toString("utf8")));
  const text = parts.filter(Boolean).join("\n").trim();
  return { text: text || "[xlsx-sin-texto-extraíble]", pages: [{ page: 1, section: "xlsx" }], degraded: !text };
}

function extractTextFromPdfStreamBody(body, streamHeader) {
  const chunks = [];
  if (/\/FlateDecode/i.test(streamHeader)) {
    try {
      const inflated = inflateSync(Buffer.from(body, "latin1"));
      const inflatedLatin = inflated.toString("latin1");
      collectPdfLiteralStrings(inflatedLatin, chunks);
    } catch {
      /* fallback a extracción sin descompresión */
    }
  }
  if (chunks.length === 0) {
    collectPdfLiteralStrings(body, chunks);
  }
  return chunks;
}

function collectPdfLiteralStrings(body, chunks) {
  const paren = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
  let m;
  while ((m = paren.exec(body)) !== null) {
    const t = m[1].replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\\(/g, "(").replace(/\\\)/g, ")");
    if (t.trim()) chunks.push(t);
  }
}

function extractPdfText(buffer) {
  const raw = buffer.toString("latin1");
  const chunks = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRe.exec(raw)) !== null) {
    const streamHeaderStart = Math.max(0, match.index - 200);
    const header = raw.slice(streamHeaderStart, match.index + 20);
    const body = match[1];
    const fromStream = extractTextFromPdfStreamBody(body, header);
    chunks.push(...fromStream);
  }
  if (chunks.length === 0) {
    const lit = raw.match(/\(([^)]{4,200})\)/g) ?? [];
    for (const l of lit) {
      chunks.push(l.slice(1, -1));
    }
  }
  const text = chunks.join("\n").trim();
  return {
    text: text || "[pdf-sin-texto-extraíble]",
    pages: [{ page: 1, section: "pdf" }]
  };
}

export function detectDocumentLang(text) {
  const sample = text.slice(0, 2000).toLowerCase();
  const score = { es: 0, en: 0, fr: 0, nl: 0 };
  const hints = {
    es: [" el ", " la ", " de ", " que ", " para ", " con "],
    en: [" the ", " and ", " for ", " with ", " this ", " that "],
    fr: [" le ", " la ", " les ", " des ", " pour ", " avec "],
    nl: [" de ", " het ", " een ", " voor ", " met ", " van "]
  };
  for (const [lang, words] of Object.entries(hints)) {
    for (const w of words) {
      if (sample.includes(w)) score[lang] += 1;
    }
  }
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : "und";
}
