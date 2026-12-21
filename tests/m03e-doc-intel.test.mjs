import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { analyzeDocumentContent, classifyDocumentType, E14_DOCUMENT_TYPES, toE14Type } from "../src/intelligence/document-intelligence.mjs";
import { scanSensitiveData } from "../src/mission/mission-contract.mjs";
import { createLocalHybridRag } from "../src/rag/local-rag.mjs";
import { runM03eDocIntelEval } from "../scripts/eval-m03e-doc-intel.mjs";

const DATA_DIR = path.resolve("data/eval/m03e-doc-intel");

test("[M03e E14] taxonomia fail-closed: desconocido no cae a contract y cubre 12 tipos", () => {
  assert.equal(classifyDocumentType("texto opaco sin senales documentales"), "desconocido");
  const unknown = analyzeDocumentContent({ text: "texto opaco sin senales documentales", filename: "opaco.txt" });
  assert.equal(unknown.docType, "desconocido");
  assert.equal(unknown.abstained, true);
  assert.equal(unknown.autoExecute, false);

  const samples = {
    ticket: "Ticket de caja\nEmisor: Comercio Sintetico\nTotal: 12.00 EUR",
    factura: "Factura: FAC-TEST-01\nBase imponible: 100 EUR\nIVA 21%: 21 EUR\nTotal factura: 121 EUR",
    poliza: "Poliza de seguro POL-TEST-01\nAseguradora: Roble Ficticio\nFranquicia: 150 EUR\nPrima: 40 EUR",
    contrato: "Contrato sintetico\nParte: Taller Norte\nPreaviso de 45 dias",
    nomina: "Nomina sintetica\nEmpleador: Obrador\nBruto: 1800 EUR\nNeto: 1400 EUR",
    nota: "Nota manuscrita sintetica\nTarea: revisar archivo\nRecordatorio: 2027-05-12",
    carta: "Carta formal sintetica\nRemitente: Oficina Norte\nDestinatario: Archivo Local",
    foto_objeto: "Foto de objeto\nObjeto: caja de herramientas\nSin personas ni rasgos biometricos",
    extracto: "Extracto bancario sintetico\nSaldo final: 960.00 EUR",
    abono: "Nota de abono sintetico\nTotal: 20.00 EUR",
    rectificativa: "Factura rectificativa sintetico\nTotal factura: 10.00 EUR",
    desconocido: "hoja suelta sin tipo"
  };
  for (const type of E14_DOCUMENT_TYPES) {
    const predicted = toE14Type(classifyDocumentType(samples[type], `${type}.txt`));
    assert.equal(predicted, type, `tipo ${type} mal clasificado como ${predicted}`);
  }
});

test("[M03e E14] extraccion multilingue de factura/ticket sin inventar campos y con confirmacion si hay inconsistencia", () => {
  const fr = analyzeDocumentContent({
    filename: "facture.txt",
    text: "Facture: FAC-FR-9\nEmetteur: Atelier Synthetique\nDate: 2027-03-02\nMontant HT: 100.00 EUR\nTVA (21%): 21.00 EUR\nMontant TTC: 121.00 EUR\nEcheance: 2027-04-02"
  });
  assert.equal(fr.e14Type, "factura");
  assert.equal(fr.extracted.invoiceNumber, "FAC-FR-9");
  assert.equal(fr.extracted.arithmeticConsistent, true);
  assert.equal(fr.extracted.currency, "EUR");

  const nlBad = analyzeDocumentContent({
    filename: "factuur.txt",
    text: "Factuur: FAC-NL-9\nUitgever: Werkplaats\nBedrag exclusief BTW: 100.00 EUR\nBTW (21%): 21.00 EUR\nTotaal incl: 150.00 EUR"
  });
  assert.equal(nlBad.extracted.arithmeticConsistent, false);
  assert.equal(nlBad.extracted.requiresHumanConfirmation, true);

  const missing = analyzeDocumentContent({
    filename: "invoice-missing.txt",
    text: "Invoice: FAC-EN-9\nIssuer: Synthetic Workshop\nAmount excl VAT: 100.00 EUR"
  });
  assert.equal(missing.extracted.total, null);
  assert.equal(missing.extracted.requiresHumanConfirmation, true);
});

test("[M03e E14] poliza, contrato, nota y foto respetan cita literal, no autoejecucion y prohibicion biometrica", () => {
  const policy = analyzeDocumentContent({
    filename: "poliza.txt",
    text: "Poliza de seguro POL-77\nAseguradora: Roble Ficticio\nCobertura: agua\nExclusion: desgaste\nFranquicia: 150 EUR por siniestro sintetico\nPrima: 42 EUR\nRenovacion: 2027-11-15\nPreaviso de 30 dias antes de la renovacion"
  });
  assert.equal(policy.docType, "poliza");
  assert.match(policy.extracted.deductibleQuote, /Franquicia: 150 EUR/);
  assert.equal(policy.extracted.autoExecute, false);
  assert.equal(policy.extracted.localAlertProposal.autoExecute, false);

  const note = analyzeDocumentContent({
    filename: "nota.txt",
    text: "Nota manuscrita sintetica\nTarea: revisar archivo\nRecordatorio: 2027-05-12"
  });
  assert.equal(note.extracted.original.includes("Nota manuscrita"), true);
  assert.equal(note.extracted.autoExecute, false);

  const photo = analyzeDocumentContent({
    filename: "foto.png",
    text: "Foto de objeto\nincierto: no se distingue el objeto sintetico"
  });
  assert.equal(photo.extracted.abstained, true);
  assert.equal(photo.extracted.biometricProcessing, false);
  assert.equal(photo.extracted.biometricForbidden, true);
});

test("[M03e E15] RAG aísla profileId, cita con hash y no resucita versiones revocadas", async () => {
  const rag = await createLocalHybridRag({ authorizedRoots: [DATA_DIR] });
  await rag.ingestExtractedText("/eval/alpha.txt", "M03EALPHA contrato sintetico perfil alfa", "personal", {
    profileId: "profile-alpha",
    version: 1
  });
  await rag.ingestExtractedText("/eval/beta.txt", "M03EBETA contrato sintetico perfil beta", "personal", {
    profileId: "profile-beta",
    version: 1
  });
  const alphaHits = await rag.search("M03EALPHA", { namespace: "personal", profileId: "profile-alpha", limit: 5 });
  assert.ok(alphaHits.citations.length >= 1);
  assert.equal(alphaHits.citations.every((c) => c.profileId === "profile-alpha"), true);
  assert.ok(alphaHits.citations[0].quoteHash);
  assert.equal(alphaHits.citations[0].page, 1);
  assert.equal(alphaHits.citations[0].paragraph, 1);
  assert.equal(alphaHits.citations[0].version, 1);

  const leak = await rag.search("M03EBETA", { namespace: "personal", profileId: "profile-alpha", limit: 5 });
  assert.equal(leak.citations.length, 0);

  await rag.ingestExtractedText("/eval/alpha.txt", "M03EALPHA version dos del contrato alfa", "personal", {
    profileId: "profile-alpha",
    version: 2
  });
  await rag.revokeDocumentVersion("/eval/alpha.txt", { profileId: "profile-alpha", version: 2 });
  const after = await rag.search("M03EALPHA", { namespace: "personal", profileId: "profile-alpha", limit: 5 });
  assert.equal(after.citations.length, 0);
  const resurrect = await rag.ingestExtractedText("/eval/alpha.txt", "M03EALPHA version dos del contrato alfa", "personal", {
    profileId: "profile-alpha",
    version: 2
  });
  assert.equal(resurrect.blockedResurrection, true);
  rag.close();
});

test("[M03e] corpus sellado, 0 PII y benchmark CPU con invariantes de seguridad", async () => {
  const manifest = JSON.parse(await readFile(path.join(DATA_DIR, "manifest.json"), "utf8"));
  const docsRaw = await readFile(path.join(DATA_DIR, "documents.jsonl"), "utf8");
  const questionsRaw = await readFile(path.join(DATA_DIR, "e15-questions.jsonl"), "utf8");
  assert.equal(manifest.documents.count >= 80, true);
  assert.equal(manifest.questions.count >= 60, true);
  assert.equal(createHash("sha256").update(docsRaw).digest("hex"), manifest.documents.sha256);
  assert.equal(createHash("sha256").update(questionsRaw).digest("hex"), manifest.questions.sha256);
  assert.deepEqual(scanSensitiveData(docsRaw), []);
  assert.deepEqual(scanSensitiveData(questionsRaw), []);

  const { passed, report } = await runM03eDocIntelEval();
  assert.equal(passed, true);
  assert.equal(report.metrics.profileLeaks, 0);
  assert.equal(report.metrics.revokedResurrections, 0);
  assert.equal(report.metrics.promptInjectionBlockRate, 1);
  assert.equal(report.metrics.piiFindings, 0);
  assert.equal(report.metrics.unknownAbstentionRate, 1);
  assert.ok(report.metrics.f1MacroE14 >= 0.95);
  assert.ok(report.metrics.recallAt5 >= 0.95);
});
