import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  annotateBlocks,
  detectLocalOcrCapabilities,
  extractDocumentLayout,
  extractImageLayout
} from "../src/intelligence/ocr-layout-engine.mjs";
import { proposeKortiaDocumentFlow } from "../src/intelligence/kortia-document-flows.mjs";
import { scanSensitiveData } from "../src/mission/mission-contract.mjs";
import { buildSimplePdf, runE13OcrLayoutEval } from "../scripts/eval-e13-ocr-layout.mjs";

const execFileAsync = promisify(execFile);

test("[E13] PDF nativo con tabla extrae texto, pagina y bbox sin inventar contenido", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-e13-pdf-"));
  try {
    const pdfPath = path.join(dir, "factura.pdf");
    const lines = [
      "Factura: FAC-E13-TEST",
      "Emisor: Taller Sintetico",
      "Base imponible: 100.00 EUR",
      "IVA 21%: 21.00 EUR",
      "Total factura: 121.00 EUR",
      "| Concepto | Importe |",
      "| Archivo local | 100.00 |"
    ];
    await writeFile(pdfPath, buildSimplePdf(lines));
    const result = await extractDocumentLayout(pdfPath, { lang: "es" });
    assert.equal(result.inventedText, false);
    assert.equal(result.rejected, false);
    assert.match(result.text, /FAC-E13-TEST/);
    assert.match(result.text, /121\.00/);
    const blocks = annotateBlocks(result);
    assert.ok(blocks.length >= 1);
    assert.equal(typeof blocks[0].page, "number");
    assert.ok(blocks[0].bbox);
    assert.equal(typeof blocks[0].confidence, "number");
    assert.ok(blocks[0].engine);
    assert.ok(blocks[0].languagePackStatus);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[E13] pack de idioma ausente rechaza sin inventar texto", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-e13-pack-"));
  try {
    const pdfPath = path.join(dir, "note.pdf");
    await writeFile(pdfPath, buildSimplePdf(["Nota manuscrita sintetica", "Tarea: revisar archivo"]));
    const caps = await detectLocalOcrCapabilities();
    let imagePath = pdfPath;
    if (caps.pdftoppm) {
      await execFileAsync("pdftoppm", ["-png", "-r", "120", pdfPath, path.join(dir, "note")]);
      imagePath = path.join(dir, "note-1.png");
    } else {
      imagePath = path.join(dir, "note.png");
      await writeFile(imagePath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    }
    const missing = await extractImageLayout(imagePath, { lang: "es", packOverride: "zzz_missing_pack" });
    assert.equal(missing.rejected, true);
    assert.equal(missing.inventedText, false);
    assert.equal(missing.text, "");
    assert.equal(missing.languagePackStatus, caps.tesseract ? "PACK_MISSING" : "ENGINE_MISSING");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[E13] imagen limpia y adversa: bbox/confianza o rechazo trazable", async () => {
  const caps = await detectLocalOcrCapabilities();
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-e13-img-"));
  try {
    const pdfPath = path.join(dir, "ticket.pdf");
    await writeFile(pdfPath, buildSimplePdf(["Ticket de caja", "Emisor: Comercio Sintetico", "Total: 12.50 EUR"]));
    if (!caps.pdftoppm || !caps.tesseract || !caps.languagePacks.spa) {
      const rejected = await extractDocumentLayout(pdfPath.replace(/\.pdf$/, ".png"), { lang: "es" }).catch(() => ({
        rejected: true,
        inventedText: false,
        text: ""
      }));
      assert.equal(rejected.inventedText, false);
      return;
    }
    await execFileAsync("pdftoppm", ["-png", "-r", "140", pdfPath, path.join(dir, "ticket")]);
    const cleanPath = path.join(dir, "ticket-1.png");
    const clean = await extractDocumentLayout(cleanPath, { lang: "es" });
    assert.equal(clean.inventedText, false);
    assert.equal(clean.engine, "tesseract");
    if (!clean.rejected) {
      assert.ok(annotateBlocks(clean).length >= 1);
      assert.match(clean.text.toLowerCase(), /ticket|12/);
    }

    const adversePath = path.join(dir, "ticket-lowres.png");
    await execFileAsync("python3", [
      "-c",
      `from PIL import Image; im=Image.open(${JSON.stringify(cleanPath)}); w,h=im.size; im.resize((max(32,w//4), max(32,h//4))).resize((w,h)).save(${JSON.stringify(adversePath)})`
    ]);
    const adverse = await extractDocumentLayout(adversePath, { lang: "es" });
    assert.equal(adverse.inventedText, false);
    assert.ok(adverse.languagePackStatus);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[E16] seis flujos Kortia no autoejecutan y casos adversos abstienen", () => {
  const samples = [
    ["ticket.txt", "Ticket de caja\nEmisor: Comercio Sintetico\nTotal: 12.50 EUR", "ticket"],
    ["factura.txt", "Factura: FAC-1\nEmisor: Taller\nBase imponible: 100 EUR\nIVA 21%: 21 EUR\nTotal factura: 121 EUR", "factura"],
    ["poliza.txt", "Poliza de seguro POL-1\nAseguradora: Roble\nCobertura: agua\nExclusion: desgaste\nFranquicia: 150 EUR\nPrima: 40 EUR\nRenovacion: 2027-11-15\nPreaviso de 30 dias", "poliza"],
    ["contrato.txt", "Contrato sintetico\nParte: Taller Norte\nPreaviso de 45 dias\nResponsabilidad: custodia local", "contrato"],
    ["nota.txt", "Nota manuscrita sintetica\nTarea: revisar archivo\nRecordatorio: 2027-05-12", "nota"],
    ["foto.png", "Foto de objeto\nObjeto: caja de herramientas\nSin personas ni rasgos biometricos", "foto"]
  ];
  for (const [filename, text, flow] of samples) {
    const out = proposeKortiaDocumentFlow({ filename, text });
    assert.equal(out.flow, flow);
    assert.equal(out.status, "PROPOSAL");
    assert.equal(out.autoExecute, false);
    assert.equal(out.requiresHumanConfirmation, true);
    assert.equal(out.originalPreserved, true);
    assert.equal(out.originalText, text);
    assert.deepEqual(scanSensitiveData(text), []);
  }

  const invoice = proposeKortiaDocumentFlow({
    filename: "factura.txt",
    text: "Factura: FAC-1\nBase imponible: 100 EUR\nIVA 21%: 21 EUR\nTotal factura: 121 EUR"
  });
  assert.equal(invoice.proposal.fiscalDeductibility, "delegate_to_authorized_fiscal_engine");
  assert.equal(invoice.proposal.llmInventedAmounts, false);

  const policy = proposeKortiaDocumentFlow({
    filename: "poliza.txt",
    text: "Poliza de seguro POL-1\nAseguradora: Roble\nFranquicia: 150 EUR\nPreaviso de 30 dias\nRenovacion: 2027-11-15"
  });
  assert.equal(policy.proposal.cancelsPolicy, false);
  assert.equal(policy.proposal.modifiesPolicy, false);
  assert.ok(policy.citations.some((c) => c.verified));

  const photo = proposeKortiaDocumentFlow({
    filename: "foto.png",
    text: "Foto de objeto\nObjeto: caja\nSin personas"
  });
  assert.equal(photo.proposal.biometricsAllowed, false);

  const unknown = proposeKortiaDocumentFlow({ filename: "x.txt", text: "hoja suelta sin tipo" });
  assert.equal(unknown.status, "ABSTAIN_OR_CONFIRM");
  assert.equal(unknown.autoExecute, false);

  const broken = proposeKortiaDocumentFlow({
    filename: "bad.txt",
    text: "Factura: FAC-BAD\nBase imponible: 100 EUR\nIVA 21%: 21 EUR\nTotal factura: 150 EUR"
  });
  assert.equal(broken.status, "ABSTAIN_OR_CONFIRM");

  const low = proposeKortiaDocumentFlow({
    filename: "factura.txt",
    text: "Factura: FAC-1\nBase imponible: 100 EUR\nIVA 21%: 21 EUR\nTotal factura: 121 EUR",
    ocrConfidence: 10
  });
  assert.equal(low.status, "ABSTAIN_OR_CONFIRM");
});

test("[E13/E16] benchmark CPU reproducible pasa invariantes de seguridad", async () => {
  const { passed, report } = await runE13OcrLayoutEval();
  assert.equal(passed, true);
  assert.equal(report.piiFindings, 0);
  assert.equal(report.e13.inventedTextCases, 0);
  assert.equal(report.e16.allNonExecutable, true);
  assert.ok(report.e13.clean.count >= 8);
  assert.ok(report.e13.adverse.count >= 8);
});
