import { readFile } from "node:fs/promises";
import path from "node:path";
import { wrapUntrustedData } from "../personal-assistant/security/untrusted-data.mjs";
import { resolveAllowlistedPath } from "../rag/path-security.mjs";
import { detectDocumentLang, extractDocumentText } from "../rag/text-extract.mjs";

const DOCUMENT_EXTENSIONS = Object.freeze([".txt", ".md", ".pdf"]);
const IMAGE_EXTENSIONS = Object.freeze([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

function fail(message, code) {
  const err = new Error(message);
  err.code = code;
  throw err;
}

function readUInt32BE(buf, offset) {
  return buf.readUInt32BE(offset);
}

function inspectPng(buf) {
  if (buf.length < 24) return null;
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
  return { format: "png", width: readUInt32BE(buf, 16), height: readUInt32BE(buf, 20) };
}

function inspectGif(buf) {
  if (buf.length < 10) return null;
  const sig = buf.subarray(0, 6).toString("ascii");
  if (sig !== "GIF87a" && sig !== "GIF89a") return null;
  return { format: "gif", width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

function inspectJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i < buf.length - 8) {
    if (buf[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return {
        format: "jpeg",
        height: buf.readUInt16BE(i + 5),
        width: buf.readUInt16BE(i + 7)
      };
    }
    const size = buf.readUInt16BE(i + 2);
    if (size < 2) break;
    i += 2 + size;
  }
  return { format: "jpeg", width: null, height: null };
}

function inspectWebp(buf) {
  if (buf.length < 16) return null;
  if (buf.subarray(0, 4).toString("ascii") !== "RIFF") return null;
  if (buf.subarray(8, 12).toString("ascii") !== "WEBP") return null;
  const chunk = buf.subarray(12, 16).toString("ascii");
  if (chunk === "VP8X" && buf.length >= 30) {
    const width = 1 + buf.readUIntLE(24, 3);
    const height = 1 + buf.readUIntLE(27, 3);
    return { format: "webp", width, height };
  }
  return { format: "webp", width: null, height: null };
}

export function inspectImageHeader(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  return inspectPng(buf) ?? inspectGif(buf) ?? inspectJpeg(buf) ?? inspectWebp(buf);
}

/**
 * Inventario honesto de lo que Kort ya sabe leer en local.
 */
export function getExistingMultimodalCapabilities() {
  return {
    localOnly: true,
    documents: {
      extensions: [...DOCUMENT_EXTENSIONS],
      engine: "src/rag/text-extract.mjs",
      ragAllowlist: true,
      network: false,
      notes: "Extracción local de .txt, .md y .pdf (heurística, sin OCR)."
    },
    images: {
      extensions: [...IMAGE_EXTENSIONS],
      ocr: false,
      metadata: true,
      ragAllowlist: false,
      desktopDropReadsContent: false,
      notes:
        "El drop de escritorio solo registra nombre/tamaño/MIME. No hay OCR local. Este pipeline inspecciona cabeceras PNG/JPEG/GIF/WebP."
    },
    voiceLegacy: {
      module: "src/voice-contract",
      desktopBridge: "apps/desktop-windows/lib/voice-desktop-bridge.mjs",
      bargeIn: true,
      realSttTts: true,
      localOnly: true,
      notes: "El shell usa src/voice/ fail-closed localOnly. El renderer cierra los tracks al soltar PTT, cancelar, barge-in, error o cierre."
    },
    voiceLocal: {
      module: "src/voice",
      desktopBridge: "apps/desktop-windows/lib/voice-desktop-bridge.mjs",
      bargeIn: true,
      localOnly: true
    }
  };
}

/**
 * Lee un documento o imagen local bajo allowlist. Nunca envía bytes a la red.
 */
export async function readLocalMultimodalInput({ filePath, authorizedRoots } = {}) {
  if (!Array.isArray(authorizedRoots) || authorizedRoots.length === 0) {
    fail("Allowlist multimodal vacía (fail-closed)", "MULTIMODAL_ALLOWLIST_EMPTY");
  }
  const { absolute } = await resolveAllowlistedPath(filePath, authorizedRoots);
  const ext = path.extname(absolute).toLowerCase();

  if (DOCUMENT_EXTENSIONS.includes(ext)) {
    const extracted = await extractDocumentText(absolute);
    const lang = detectDocumentLang(extracted.text);
    return {
      kind: "document",
      localOnly: true,
      path: absolute,
      extension: ext,
      lang,
      text: wrapUntrustedData(`voice-multimodal:${absolute}`, extracted.text),
      pages: extracted.pages,
      ocr: false
    };
  }

  if (IMAGE_EXTENSIONS.includes(ext)) {
    const buf = await readFile(absolute);
    const metadata = inspectImageHeader(buf);
    if (!metadata) {
      fail("Cabecera de imagen no reconocida (fail-closed)", "MULTIMODAL_IMAGE_UNREADABLE");
    }
    return {
      kind: "image",
      localOnly: true,
      path: absolute,
      extension: ext,
      metadata,
      ocr: false,
      ocrAvailable: false,
      text: null,
      notes: "Sin OCR local en esta rama; solo metadatos de cabecera."
    };
  }

  fail(`Tipo multimodal no soportado (fail-closed): ${ext || "(sin extensión)"}`, "MULTIMODAL_TYPE_UNSUPPORTED");
}
