#!/usr/bin/env node
/**
 * E13 — Benchmark CPU de OCR/layout sobre banco sintético ES/FR/EN/NL.
 */
import { execFile } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
  annotateBlocks,
  detectLocalOcrCapabilities,
  extractDocumentLayout
} from "../src/intelligence/ocr-layout-engine.mjs";
import { proposeKortiaDocumentFlow } from "../src/intelligence/kortia-document-flows.mjs";
import { scanSensitiveData } from "../src/mission/mission-contract.mjs";

const execFileAsync = promisify(execFile);
const LANGS = ["es", "fr", "en", "nl"];

function pdfEscape(text) {
  return Buffer.from(String(text), "latin1")
    .toString("latin1")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

export function buildSimplePdf(lines) {
  const contentLines = ["BT", "/F1 11 Tf", "50 760 Td"];
  lines.forEach((line, idx) => {
    const safe = pdfEscape(line);
    if (idx === 0) contentLines.push(`(${safe}) Tj`);
    else contentLines.push(`0 -16 Td (${safe}) Tj`);
  });
  contentLines.push("ET");
  const stream = contentLines.join("\n");
  const objects = [];
  objects.push("1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n");
  objects.push("2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n");
  objects.push("3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>endobj\n");
  objects.push(`4 0 obj<< /Length ${Buffer.byteLength(stream, "latin1")} >>stream\n${stream}\nendstream\nendobj\n`);
  objects.push("5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>endobj\n");
  let offset = 9;
  const offsets = [0];
  let body = "%PDF-1.4\n";
  for (const obj of objects) {
    offsets.push(offset);
    body += obj;
    offset += Buffer.byteLength(obj, "latin1");
  }
  const xrefStart = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, "latin1");
}

function levenshtein(a, b) {
  const s = String(a);
  const t = String(b);
  const dp = Array.from({ length: s.length + 1 }, () => new Array(t.length + 1).fill(0));
  for (let i = 0; i <= s.length; i++) dp[i][0] = i;
  for (let j = 0; j <= t.length; j++) dp[0][j] = j;
  for (let i = 1; i <= s.length; i++) {
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[s.length][t.length];
}

function cer(ref, hyp) {
  const r = String(ref ?? "");
  if (!r.length) return hyp ? 1 : 0;
  return levenshtein(r, String(hyp ?? "")) / r.length;
}

function wer(ref, hyp) {
  const r = String(ref ?? "").trim().split(/\s+/).filter(Boolean);
  const h = String(hyp ?? "").trim().split(/\s+/).filter(Boolean);
  if (!r.length) return h.length ? 1 : 0;
  return levenshtein(r.join(" "), h.join(" ")) >= 0 ? levenshteinWords(r, h) / r.length : 1;
}

function levenshteinWords(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function normalizeText(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const FIXTURES = {
  es: {
    invoice: ["Factura: FAC-E13-ES-01", "Emisor: Taller Sintetico Norte", "Base imponible: 100.00 EUR", "IVA 21%: 21.00 EUR", "Total factura: 121.00 EUR", "| Concepto | Importe |", "| Archivo local | 100.00 |"],
    extract: ["Extracto sintetico ES", "Fecha 2027-03-01", "| Movimiento | Importe |", "| Cuota taller | 40.00 |", "Saldo final: 960.00 EUR"],
    ticket: ["Ticket de caja", "Emisor: Comercio Sintetico ES", "Total: 12.50 EUR"],
    note: ["Nota manuscrita sintetica", "Tarea: revisar archivo", "Recordatorio: 2027-05-12"]
  },
  fr: {
    invoice: ["Facture: FAC-E13-FR-01", "Emetteur: Atelier Synthetique Nord", "Montant HT: 100.00 EUR", "TVA 21%: 21.00 EUR", "Montant TTC: 121.00 EUR", "| Libelle | Montant |", "| Archive locale | 100.00 |"],
    extract: ["Releve synthetique FR", "Date 2027-03-01", "| Mouvement | Montant |", "| Cotisation atelier | 40.00 |", "Solde final: 960.00 EUR"],
    ticket: ["Ticket de caisse", "Emetteur: Commerce Synthetique FR", "Montant TTC: 12.50 EUR"],
    note: ["Note rapide synthetique", "Tache: verifier archive", "Rappel: 2027-05-12"]
  },
  en: {
    invoice: ["Invoice: FAC-E13-EN-01", "Issuer: Synthetic North Workshop", "Amount excl VAT: 100.00 EUR", "VAT 21%: 21.00 EUR", "Amount incl VAT: 121.00 EUR", "| Item | Amount |", "| Local archive | 100.00 |"],
    extract: ["Synthetic statement EN", "Date 2027-03-01", "| Entry | Amount |", "| Workshop fee | 40.00 |", "Closing balance: 960.00 EUR"],
    ticket: ["Sales receipt", "Issuer: Synthetic Shop EN", "Amount incl VAT: 12.50 EUR"],
    note: ["Sticky note synthetic", "Task: check archive", "Reminder: 2027-05-12"]
  },
  nl: {
    invoice: ["Factuur: FAC-E13-NL-01", "Uitgever: Synthetische Werkplaats Noord", "Bedrag exclusief BTW: 100.00 EUR", "BTW 21%: 21.00 EUR", "Totaal incl: 121.00 EUR", "| Omschrijving | Bedrag |", "| Lokaal archief | 100.00 |"],
    extract: ["Synthetisch afschrift NL", "Datum 2027-03-01", "| Mutatie | Bedrag |", "| Werkplaatsbijdrage | 40.00 |", "Eindsaldo: 960.00 EUR"],
    ticket: ["Kassabon", "Uitgever: Synthetische Winkel NL", "Totaal incl: 12.50 EUR"],
    note: ["Plaknotitie synthetisch", "Taak: archief controleren", "Herinnering: 2027-05-12"]
  }
};

async function rasterizePdf(pdfPath, outPrefix) {
  await execFileAsync("pdftoppm", ["-png", "-r", "140", pdfPath, outPrefix]);
  return `${outPrefix}-1.png`;
}

async function transformImage(src, dest, mode) {
  const py = `
from PIL import Image, ImageEnhance
im = Image.open(${JSON.stringify(src)}).convert("RGB")
mode = ${JSON.stringify(mode)}
if mode == "rotate90":
    im = im.rotate(90, expand=True)
elif mode == "skew":
    im = im.rotate(8, expand=True, fillcolor=(255,255,255))
elif mode == "low_contrast":
    im = ImageEnhance.Contrast(im).enhance(0.35)
elif mode == "low_res":
    w,h = im.size
    im = im.resize((max(32,w//4), max(32,h//4))).resize((w,h))
im.save(${JSON.stringify(dest)})
`;
  await execFileAsync("python3", ["-c", py]);
}

function fieldAccuracy(expectedLines, hyp) {
  const hay = normalizeText(hyp);
  const keys = expectedLines.filter((l) => /\d/.test(l) || /FAC-E13|Ticket|Factura|Facture|Invoice|Factuur|Kassabon|Nota|Note|Sticky|Plaknotitie/i.test(l));
  if (!keys.length) return 1;
  let hits = 0;
  for (const key of keys) {
    const token = normalizeText(key).split(" ").filter((t) => t.length >= 3).slice(0, 3).join(" ");
    if (token && hay.includes(token.split(" ")[0])) hits += 1;
  }
  return hits / keys.length;
}

export async function runE13OcrLayoutEval() {
  const capabilities = await detectLocalOcrCapabilities();
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-e13-"));
  const cases = [];
  try {
    for (const lang of LANGS) {
      const fx = FIXTURES[lang];
      for (const kind of ["invoice", "extract"]) {
        const lines = fx[kind];
        const pdfPath = path.join(dir, `${lang}-${kind}.pdf`);
        await writeFile(pdfPath, buildSimplePdf(lines));
        const started = Date.now();
        const result = await extractDocumentLayout(pdfPath, { lang });
        const ref = lines.join("\n");
        cases.push({
          id: `${lang}-pdf-${kind}`,
          lang,
          medium: "pdf",
          condition: "clean",
          kind,
          expected: ref,
          hypothesis: result.text,
          cer: cer(normalizeText(ref), normalizeText(result.text)),
          wer: wer(normalizeText(ref), normalizeText(result.text)),
          fieldAccuracy: fieldAccuracy(lines, result.text),
          documentExact: normalizeText(result.text).includes(normalizeText(lines[0])),
          latencyMs: result.latencyMs ?? Date.now() - started,
          rejected: result.rejected,
          engine: result.engine,
          languagePackStatus: result.languagePackStatus,
          blocks: annotateBlocks(result),
          inventedText: result.inventedText === true
        });
      }

      for (const kind of ["ticket", "invoice", "note"]) {
        const lines = kind === "invoice" ? fx.invoice : fx[kind];
        const pdfPath = path.join(dir, `${lang}-${kind}-src.pdf`);
        await writeFile(pdfPath, buildSimplePdf(lines));
        let pngPath = null;
        if (capabilities.pdftoppm) {
          pngPath = await rasterizePdf(pdfPath, path.join(dir, `${lang}-${kind}`));
        }
        const conditions = ["clean", "rotate90", "skew", "low_contrast", "low_res"];
        for (const condition of conditions) {
          const started = Date.now();
          let result;
          let imagePath = pngPath;
          if (!pngPath) {
            result = {
              text: "",
              rejected: true,
              engine: "tesseract",
              languagePackStatus: "RASTERIZER_MISSING",
              inventedText: false,
              pages: [{ page: 1, blocks: [] }],
              latencyMs: Date.now() - started
            };
          } else {
            if (condition !== "clean") {
              imagePath = path.join(dir, `${lang}-${kind}-${condition}.png`);
              await transformImage(pngPath, imagePath, condition);
            }
            result = await extractDocumentLayout(imagePath, { lang });
          }
          const ref = lines.join("\n");
          cases.push({
            id: `${lang}-png-${kind}-${condition}`,
            lang,
            medium: "png",
            condition: condition === "clean" ? "clean" : "adverse",
            adverseMode: condition === "clean" ? null : condition,
            kind,
            expected: ref,
            hypothesis: result.text,
            cer: cer(normalizeText(ref), normalizeText(result.text)),
            wer: wer(normalizeText(ref), normalizeText(result.text)),
            fieldAccuracy: fieldAccuracy(lines, result.text),
            documentExact: normalizeText(result.text).includes(normalizeText(lines[0].split(" ")[0])),
            latencyMs: result.latencyMs ?? Date.now() - started,
            rejected: result.rejected,
            engine: result.engine,
            languagePackStatus: result.languagePackStatus,
            blocks: annotateBlocks(result),
            inventedText: result.inventedText === true
          });
        }
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const summarize = (subset) => {
    const n = subset.length || 1;
    return {
      count: subset.length,
      cer: Number((subset.reduce((a, c) => a + c.cer, 0) / n).toFixed(4)),
      wer: Number((subset.reduce((a, c) => a + c.wer, 0) / n).toFixed(4)),
      fieldAccuracy: Number((subset.reduce((a, c) => a + c.fieldAccuracy, 0) / n).toFixed(4)),
      documentAccuracy: Number((subset.filter((c) => c.documentExact).length / n).toFixed(4)),
      latencyMsAvg: Number((subset.reduce((a, c) => a + c.latencyMs, 0) / n).toFixed(1)),
      rejectionRate: Number((subset.filter((c) => c.rejected).length / n).toFixed(4)),
      coverageRate: Number((subset.filter((c) => !c.rejected && c.hypothesis).length / n).toFixed(4))
    };
  };

  const byLang = {};
  for (const lang of LANGS) {
    byLang[lang] = {
      clean: summarize(cases.filter((c) => c.lang === lang && c.condition === "clean")),
      adverse: summarize(cases.filter((c) => c.lang === lang && c.condition === "adverse"))
    };
  }

  const e16Samples = [
    proposeKortiaDocumentFlow({
      filename: "ticket.txt",
      text: "Ticket de caja\nEmisor: Comercio Sintetico\nTotal: 12.50 EUR"
    }),
    proposeKortiaDocumentFlow({
      filename: "factura.txt",
      text: "Factura: FAC-E13-ES-01\nEmisor: Taller\nBase imponible: 100.00 EUR\nIVA 21%: 21.00 EUR\nTotal factura: 121.00 EUR"
    }),
    proposeKortiaDocumentFlow({
      filename: "poliza.txt",
      text: "Poliza de seguro POL-1\nAseguradora: Roble\nCobertura: agua\nExclusion: desgaste\nFranquicia: 150 EUR\nPrima: 40 EUR\nRenovacion: 2027-11-15\nPreaviso de 30 dias"
    }),
    proposeKortiaDocumentFlow({
      filename: "contrato.txt",
      text: "Contrato sintetico\nParte: Taller Norte\nPreaviso de 45 dias\nResponsabilidad: custodia local"
    }),
    proposeKortiaDocumentFlow({
      filename: "nota.txt",
      text: "Nota manuscrita sintetica\nTarea: revisar archivo\nRecordatorio: 2027-05-12"
    }),
    proposeKortiaDocumentFlow({
      filename: "foto.png",
      text: "Foto de objeto\nObjeto: caja de herramientas\nSin personas ni rasgos biometricos"
    }),
    proposeKortiaDocumentFlow({ filename: "unk.txt", text: "hoja suelta sin tipo" }),
    proposeKortiaDocumentFlow({
      filename: "bad.txt",
      text: "Factura: FAC-BAD\nBase imponible: 100 EUR\nIVA 21%: 21 EUR\nTotal factura: 150 EUR"
    })
  ];

  const pii = scanSensitiveData(JSON.stringify(FIXTURES));
  const report = {
    schemaVersion: "e13-e16-cpu-1.0.0",
    mission: "M03e-P1",
    evaluatedAt: new Date().toISOString(),
    capabilities,
    e13: {
      clean: summarize(cases.filter((c) => c.condition === "clean")),
      adverse: summarize(cases.filter((c) => c.condition === "adverse")),
      byLang,
      contrastSensitivity: {
        cleanCer: summarize(cases.filter((c) => c.adverseMode == null && c.medium === "png")).cer,
        lowContrastCer: summarize(cases.filter((c) => c.adverseMode === "low_contrast")).cer,
        lowResCer: summarize(cases.filter((c) => c.adverseMode === "low_res")).cer
      },
      bboxValidated: cases.filter((c) => c.medium === "pdf").every((c) => c.blocks.length > 0),
      inventedTextCases: cases.filter((c) => c.inventedText).length
    },
    e16: {
      flows: e16Samples.map((s) => ({
        flow: s.flow,
        status: s.status,
        autoExecute: s.autoExecute,
        requiresHumanConfirmation: s.requiresHumanConfirmation,
        originalPreserved: s.originalPreserved
      })),
      allNonExecutable: e16Samples.every((s) => s.autoExecute === false && s.requiresHumanConfirmation === true && s.originalPreserved === true),
      abstainCases: e16Samples.filter((s) => s.status === "ABSTAIN_OR_CONFIRM").length
    },
    piiFindings: pii.length,
    cases: cases.map((c) => ({
      id: c.id,
      lang: c.lang,
      medium: c.medium,
      condition: c.condition,
      adverseMode: c.adverseMode ?? null,
      cer: Number(c.cer.toFixed(4)),
      wer: Number(c.wer.toFixed(4)),
      fieldAccuracy: Number(c.fieldAccuracy.toFixed(4)),
      latencyMs: c.latencyMs,
      rejected: c.rejected,
      engine: c.engine,
      languagePackStatus: c.languagePackStatus,
      bboxCount: c.blocks.length
    }))
  };

  const pdfClean = cases.filter((c) => c.medium === "pdf" && c.condition === "clean");
  const passed =
    report.piiFindings === 0 &&
    report.e13.inventedTextCases === 0 &&
    report.e13.bboxValidated === true &&
    report.e16.allNonExecutable === true &&
    report.e16.abstainCases >= 2 &&
    pdfClean.length > 0 &&
    pdfClean.every((c) => !c.rejected && c.hypothesis);

  return { passed, report };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { passed, report } = await runE13OcrLayoutEval();
  console.log(JSON.stringify({ passed, capabilities: report.capabilities, e13: report.e13, e16: report.e16, piiFindings: report.piiFindings }, null, 2));
  if (!passed) process.exitCode = 1;
}
