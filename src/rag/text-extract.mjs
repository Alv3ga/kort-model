import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { assertSafeExtension } from "./path-security.mjs";

/**
 * Extracción local sin red: .txt, .md, .pdf (heurística PDF sin dependencias externas).
 */

export async function extractDocumentText(absolutePath) {
  const ext = assertSafeExtension(absolutePath);
  const buf = await readFile(absolutePath);
  if (ext === ".txt" || ext === ".md") {
    return { text: buf.toString("utf8"), pages: [{ page: 1, section: ext === ".md" ? "markdown" : "text" }] };
  }
  if (ext === ".pdf") {
    return extractPdfText(buf);
  }
  throw new Error("Tipo no soportado");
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