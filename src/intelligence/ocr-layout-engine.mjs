/**
 * E13 — OCR/layout local en CPU.
 * PDF digital: pdftotext/poppler primero. Imágenes: tesseract con packs reales.
 * Si falta motor o pack, rechazo seguro sin inventar texto.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, readFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { extractDocumentText } from "../rag/text-extract.mjs";

const execFileAsync = promisify(execFile);

export const LANG_TO_TESSERACT = Object.freeze({
  es: "spa",
  fr: "fra",
  en: "eng",
  nl: "nld"
});

async function commandExists(bin) {
  try {
    await execFileAsync("which", [bin]);
    return true;
  } catch {
    return false;
  }
}

export async function detectLocalOcrCapabilities() {
  const pdftotext = await commandExists("pdftotext");
  const pdftoppm = await commandExists("pdftoppm");
  const tesseract = await commandExists("tesseract");
  const languagePacks = { spa: false, fra: false, eng: false, nld: false };
  if (tesseract) {
    try {
      const { stdout, stderr } = await execFileAsync("tesseract", ["--list-langs"]);
      const listed = `${stdout}\n${stderr}`
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.toLowerCase().includes("list of available"));
      for (const pack of Object.keys(languagePacks)) {
        languagePacks[pack] = listed.includes(pack);
      }
    } catch {
      /* keep false */
    }
  }
  return {
    pdftotext,
    pdftoppm,
    tesseract,
    languagePacks,
    cpuOnly: true
  };
}

function languagePackStatus(capabilities, lang) {
  const pack = LANG_TO_TESSERACT[lang] ?? null;
  if (!pack) return { pack: null, status: "UNSUPPORTED_LANGUAGE" };
  if (!capabilities.tesseract) return { pack, status: "ENGINE_MISSING" };
  if (!capabilities.languagePacks[pack]) return { pack, status: "PACK_MISSING" };
  return { pack, status: "AVAILABLE" };
}

function emptyRejection({ engine, languagePackStatus, reason, page = 1 }) {
  return {
    ok: false,
    rejected: true,
    inventedText: false,
    text: "",
    engine,
    languagePackStatus,
    reason,
    pages: [
      {
        page,
        blocks: [],
        text: ""
      }
    ]
  };
}

function parseTesseractTsv(tsv) {
  const lines = String(tsv ?? "").trim().split(/\r?\n/);
  if (lines.length <= 1) return [];
  const blocks = [];
  for (const line of lines.slice(1)) {
    const cols = line.split("\t");
    if (cols.length < 12) continue;
    const text = cols[11] ?? "";
    if (!text.trim()) continue;
    const conf = Number(cols[10]);
    blocks.push({
      page: Number(cols[1]) || 1,
      bbox: {
        x: Number(cols[6]) || 0,
        y: Number(cols[7]) || 0,
        w: Number(cols[8]) || 0,
        h: Number(cols[9]) || 0
      },
      confidence: Number.isFinite(conf) ? conf : 0,
      text
    });
  }
  return blocks;
}

export function reconstructTextFromBlocks(blocks) {
  const ordered = [...(blocks ?? [])].sort((a, b) => {
    const dy = (a.bbox?.y ?? 0) - (b.bbox?.y ?? 0);
    if (Math.abs(dy) > 8) return dy;
    return (a.bbox?.x ?? 0) - (b.bbox?.x ?? 0);
  });
  const lines = [];
  for (const block of ordered) {
    const y = block.bbox?.y ?? 0;
    const last = lines[lines.length - 1];
    if (!last || Math.abs(y - last.y) > 8) {
      lines.push({ y, words: [block.text] });
    } else {
      last.words.push(block.text);
    }
  }
  return lines.map((line) => line.words.join(" ")).join("\n").trim();
}

function readPngSize(buffer) {
  if (!buffer || buffer.length < 24) return null;
  if (buffer[0] !== 0x89 || buffer.toString("ascii", 1, 4) !== "PNG") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export async function inspectImageResolution(filePath, { minSide = 80, relativeScale = 1 } = {}) {
  const buf = await readFile(filePath);
  const size = readPngSize(buf);
  if (!size) {
    return { ok: true, width: null, height: null, lowResolution: false, reason: null };
  }
  const lowResolution = size.width <= minSide || size.height <= minSide || relativeScale <= 0.3;
  return {
    ok: !lowResolution,
    width: size.width,
    height: size.height,
    lowResolution,
    reason: lowResolution ? "LOW_RESOLUTION_OR_DPI" : null
  };
}

function parsePdftotextBbox(html) {
  const pages = [];
  const pageRe = /<page\b([^>]*)>([\s\S]*?)<\/page>/gi;
  let pageMatch;
  let pageNo = 0;
  while ((pageMatch = pageRe.exec(html)) !== null) {
    pageNo += 1;
    const body = pageMatch[2];
    const blocks = [];
    const wordRe = /<word\b([^>]*)>([\s\S]*?)<\/word>/gi;
    let wordMatch;
    while ((wordMatch = wordRe.exec(body)) !== null) {
      const attrs = wordMatch[1];
      const text = wordMatch[2].replace(/<[^>]+>/g, "").trim();
      if (!text) continue;
      const num = (name) => {
        const m = attrs.match(new RegExp(`${name}="([^"]+)"`));
        return m ? Number(m[1]) : 0;
      };
      const xMin = num("xMin");
      const yMin = num("yMin");
      const xMax = num("xMax");
      const yMax = num("yMax");
      blocks.push({
        page: pageNo,
        bbox: { x: xMin, y: yMin, w: Math.max(0, xMax - xMin), h: Math.max(0, yMax - yMin) },
        confidence: 99,
        text
      });
    }
    pages.push({
      page: pageNo,
      blocks,
      text: blocks.map((b) => b.text).join(" ")
    });
  }
  return pages;
}

export async function extractPdfLayout(filePath, { lang = "es" } = {}) {
  const started = Date.now();
  const capabilities = await detectLocalOcrCapabilities();
  await access(filePath, fsConstants.R_OK);

  if (capabilities.pdftotext) {
    try {
      const { stdout: layoutText } = await execFileAsync("pdftotext", ["-layout", filePath, "-"], {
        maxBuffer: 8 * 1024 * 1024
      });
      let pages = [];
      try {
        const { stdout: bboxHtml } = await execFileAsync("pdftotext", ["-bbox-layout", filePath, "-"], {
          maxBuffer: 8 * 1024 * 1024
        });
        pages = parsePdftotextBbox(bboxHtml);
      } catch {
        pages = [];
      }
      const text = String(layoutText ?? "").trim();
      if (!pages.length) {
        pages = [
          {
            page: 1,
            text,
            blocks: text
              ? [{ page: 1, bbox: { x: 0, y: 0, w: 0, h: 0 }, confidence: 99, text }]
              : []
          }
        ];
      }
      return {
        ok: Boolean(text),
        rejected: !text,
        inventedText: false,
        text,
        engine: "pdftotext",
        languagePackStatus: "NATIVE_PDF_TEXT",
        lang,
        latencyMs: Date.now() - started,
        pages,
        capabilities
      };
    } catch (error) {
      return {
        ...emptyRejection({
          engine: "pdftotext",
          languagePackStatus: "NATIVE_PDF_TEXT",
          reason: `PDFTOTEXT_FAILED:${error?.message ?? "unknown"}`
        }),
        latencyMs: Date.now() - started,
        capabilities
      };
    }
  }

  const fallback = await extractDocumentText(filePath);
  const text = String(fallback.text ?? "").trim();
  const usable = text && text !== "[pdf-sin-texto-extraíble]";
  return {
    ok: Boolean(usable),
    rejected: !usable,
    inventedText: false,
    text: usable ? text : "",
    engine: "native-pdf-fallback",
    languagePackStatus: "PDFTOTEXT_MISSING",
    lang,
    latencyMs: Date.now() - started,
    pages: [
      {
        page: 1,
        text: usable ? text : "",
        blocks: usable ? [{ page: 1, bbox: { x: 0, y: 0, w: 0, h: 0 }, confidence: 80, text }] : []
      }
    ],
    capabilities
  };
}

export async function extractImageLayout(filePath, { lang = "es", packOverride = null, relativeScale = 1, preprocess = false } = {}) {
  const started = Date.now();
  const capabilities = await detectLocalOcrCapabilities();
  await access(filePath, fsConstants.R_OK);
  const resolution = await inspectImageResolution(filePath, { relativeScale });
  if (resolution.lowResolution && !preprocess) {
    return {
      ...emptyRejection({
        engine: "tesseract",
        languagePackStatus: "LOW_RESOLUTION",
        reason: "LOW_RESOLUTION_OR_DPI"
      }),
      lang,
      warning: "LOW_RESOLUTION_OR_DPI",
      resolution,
      latencyMs: Date.now() - started,
      capabilities
    };
  }
  const pack = packOverride
    ? {
        pack: packOverride,
        status: !capabilities.tesseract
          ? "ENGINE_MISSING"
          : capabilities.languagePacks[packOverride]
            ? "AVAILABLE"
            : "PACK_MISSING"
      }
    : languagePackStatus(capabilities, lang);
  if (pack.status !== "AVAILABLE") {
    return {
      ...emptyRejection({
        engine: "tesseract",
        languagePackStatus: pack.status,
        reason: pack.status === "PACK_MISSING" ? `LANGUAGE_PACK_MISSING:${pack.pack}` : pack.status
      }),
      lang,
      latencyMs: Date.now() - started,
      capabilities
    };
  }

  try {
    const { stdout } = await execFileAsync(
      "tesseract",
      [filePath, "stdout", "-l", pack.pack, "--psm", "6", "tsv"],
      { maxBuffer: 8 * 1024 * 1024 }
    );
    const blocks = parseTesseractTsv(stdout).map((b) => ({
      ...b,
      engine: "tesseract",
      languagePackStatus: "AVAILABLE"
    }));
    const text = reconstructTextFromBlocks(blocks);
    const meanConf =
      blocks.length === 0 ? 0 : blocks.reduce((a, b) => a + (b.confidence || 0), 0) / blocks.length;
    return {
      ok: Boolean(text) && meanConf >= 40,
      rejected: !text || meanConf < 40,
      inventedText: false,
      text,
      engine: "tesseract",
      languagePackStatus: "AVAILABLE",
      lang,
      meanConfidence: Number(meanConf.toFixed(2)),
      latencyMs: Date.now() - started,
      pages: [{ page: 1, text, blocks }],
      preprocessAvailable: true,
      capabilities
    };
  } catch (error) {
    return {
      ...emptyRejection({
        engine: "tesseract",
        languagePackStatus: "AVAILABLE",
        reason: `TESSERACT_FAILED:${error?.message ?? "unknown"}`
      }),
      lang,
      latencyMs: Date.now() - started,
      capabilities
    };
  }
}

export async function extractDocumentLayout(filePath, options = {}) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") return extractPdfLayout(filePath, options);
  if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) return extractImageLayout(filePath, options);
  return emptyRejection({
    engine: "none",
    languagePackStatus: "UNSUPPORTED_EXTENSION",
    reason: `UNSUPPORTED_EXTENSION:${ext || "(none)"}`
  });
}

export function annotateBlocks(result) {
  const blocks = [];
  for (const page of result.pages ?? []) {
    for (const block of page.blocks ?? []) {
      blocks.push({
        page: block.page ?? page.page ?? 1,
        bbox: block.bbox ?? { x: 0, y: 0, w: 0, h: 0 },
        confidence: block.confidence ?? 0,
        engine: result.engine,
        languagePackStatus: result.languagePackStatus,
        text: block.text ?? ""
      });
    }
  }
  return blocks;
}
