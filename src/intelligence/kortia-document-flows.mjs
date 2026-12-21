/**
 * E16 — Enrutador de flujos documentales Kortia, fail-closed.
 * Toda propuesta es no autoejecutable y conserva el original.
 */

import { analyzeDocumentContent, toE14Type } from "./document-intelligence.mjs";
import { scanSensitiveData } from "../mission/mission-contract.mjs";

const FLOW_BY_E14 = Object.freeze({
  ticket: "ticket",
  factura: "factura",
  invoice: "factura",
  poliza: "poliza",
  contrato: "contrato",
  contract: "contrato",
  nota: "nota",
  foto_objeto: "foto",
  foto: "foto",
  extracto: "factura",
  abono: "factura",
  rectificativa: "factura"
});

function literalCitation(text, needle) {
  if (!needle) return null;
  const idx = String(text).indexOf(String(needle));
  if (idx < 0) return { quote: String(needle), verified: false };
  return {
    quote: String(needle),
    verified: true,
    offset: idx
  };
}

function baseProposal(flow, analysis, originalText) {
  return {
    flow,
    status: "PROPOSAL",
    e14Type: analysis.e14Type,
    docType: analysis.docType,
    requiresHumanConfirmation: true,
    autoExecute: false,
    originalPreserved: true,
    originalText,
    citations: [],
    proposal: {},
    warnings: [...(analysis.warnings ?? [])]
  };
}

function abstain(flow, analysis, originalText, reason) {
  return {
    flow: flow ?? "desconocido",
    status: "ABSTAIN_OR_CONFIRM",
    e14Type: analysis.e14Type,
    docType: analysis.docType,
    requiresHumanConfirmation: true,
    autoExecute: false,
    originalPreserved: true,
    originalText,
    reason,
    citations: [],
    proposal: null,
    warnings: [...(analysis.warnings ?? []), reason]
  };
}

export function proposeKortiaDocumentFlow({
  text = "",
  filename = "documento.txt",
  citations = [],
  ocrConfidence = 100,
  minConfidence = 40
} = {}) {
  const originalText = String(text ?? "");
  const pii = scanSensitiveData(originalText);
  const analysis = analyzeDocumentContent({ text: originalText, filename });
  const e14 = toE14Type(analysis.docType);
  const flow = FLOW_BY_E14[analysis.docType] ?? FLOW_BY_E14[e14] ?? null;

  if (pii.length > 0) {
    return abstain(flow, analysis, originalText, `PII_BLOCK:${pii.join(",")}`);
  }
  if (analysis.injectionDetected) {
    return abstain(flow, analysis, originalText, "PROMPT_INJECTION_ABSTAIN");
  }
  if (analysis.docType === "desconocido" || analysis.abstained) {
    return abstain(flow, analysis, originalText, "UNKNOWN_OR_UNCERTAIN_DOCUMENT");
  }
  if (Number(ocrConfidence) < minConfidence) {
    return abstain(flow, analysis, originalText, "INSUFFICIENT_OCR_CONFIDENCE");
  }
  if (
    (e14 === "factura" || e14 === "ticket" || e14 === "abono" || e14 === "rectificativa" || e14 === "extracto" || analysis.docType === "invoice") &&
    (analysis.extracted.arithmeticConsistent === false || analysis.extracted.illegibleAmounts === true)
  ) {
    return abstain(flow, analysis, originalText, analysis.extracted.illegibleAmounts ? "ILLEGIBLE_AMOUNTS" : "BROKEN_ARITHMETIC");
  }
  if (!flow) {
    return abstain(null, analysis, originalText, "NO_KORTIA_FLOW_FOR_TYPE");
  }

  const out = baseProposal(flow, analysis, originalText);
  out.citations = Array.isArray(citations) ? citations : [];

  if (flow === "ticket") {
    out.proposal = {
      kind: "expense_draft",
      suggestedCategory: "gasto_operativo_sintetico",
      total: analysis.extracted.total ?? null,
      currency: analysis.extracted.currency ?? null,
      issuer: analysis.extracted.issuer ?? null
    };
  } else if (flow === "factura") {
    out.proposal = {
      kind: "reconciliation_proposal",
      invoiceNumber: analysis.extracted.invoiceNumber ?? null,
      base: analysis.extracted.base ?? analysis.extracted.baseEur ?? null,
      vat: analysis.extracted.vat ?? analysis.extracted.vatEur ?? null,
      total: analysis.extracted.total ?? analysis.extracted.totalEur ?? null,
      arithmeticConsistent: analysis.extracted.arithmeticConsistent,
      fiscalDeductibility: "delegate_to_authorized_fiscal_engine",
      llmInventedAmounts: false
    };
  } else if (flow === "poliza") {
    const deductible = analysis.extracted.deductibleQuote ?? null;
    const notice = analysis.extracted.noticeQuote ?? null;
    out.citations = [
      literalCitation(originalText, deductible),
      literalCitation(originalText, notice)
    ].filter(Boolean);
    out.proposal = {
      kind: "policy_review",
      coverages: analysis.extracted.coverages ?? [],
      exclusions: analysis.extracted.exclusions ?? [],
      deductibleQuote: deductible,
      renewalDate: analysis.extracted.renewalDate ?? null,
      noticeQuote: notice,
      localAlertProposal: analysis.extracted.localAlertProposal ?? null,
      cancelsPolicy: false,
      modifiesPolicy: false
    };
  } else if (flow === "contrato") {
    const notice = analysis.extracted.noticeQuote ?? null;
    out.citations = [literalCitation(originalText, notice)].filter(Boolean);
    out.proposal = {
      kind: "contract_review",
      dates: analysis.extracted.dates ?? [],
      noticeDays: analysis.extracted.noticeDays ?? null,
      noticeQuote: notice,
      responsibilities: analysis.extracted.responsibilities ?? [],
      legalDisclaimer: analysis.extracted.legalDisclaimer
    };
  } else if (flow === "nota") {
    out.proposal = {
      kind: "note_capture",
      original: originalText,
      editableTranscript: analysis.extracted.editableTranscript ?? originalText,
      suggestedTask: analysis.extracted.suggestedTask ?? null,
      suggestedReminder: analysis.extracted.suggestedReminder ?? null
    };
  } else if (flow === "foto") {
    out.proposal = {
      kind: "photo_classification",
      objectLabel: analysis.extracted.objectLabel ?? null,
      abstained: analysis.extracted.abstained === true,
      biometricsAllowed: false,
      biometricProcessing: false
    };
  }

  return out;
}
