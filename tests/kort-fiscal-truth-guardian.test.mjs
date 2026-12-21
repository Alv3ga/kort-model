import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFiscalTruthContext,
  classifyFiscalTurn,
  FISCAL_TURN,
  guardFiscalDraft
} from "../src/llm/fiscal-truth-guardian.mjs";
import { guardModelOutput } from "../src/llm/deterministic-guardian.mjs";
import { runKortiaEconomicTurn } from "../src/mission/kortia-economic-turn.mjs";
import { KORTIA_NO_GO } from "../src/mission/wealthos-invoice-contract.mjs";

const LANGS = [
  {
    lang: "es",
    educational: "¿Qué diferencia hay entre rentabilidad bruta y neta?",
    educationalDraft: "La rentabilidad bruta compara ingresos con el valor; la neta descuenta gastos.",
    missing: "¿Cuánto IRPF debo pagar?",
    invented: "El IRPF vigente es el 45% y el plazo acaba el 30.",
    unsupported: "¿Cuánto IRPF debo pagar como asalariado en el País Vasco en 2025?",
    unsupportedNeedle: /País Vasco|foral/i
  },
  {
    lang: "fr",
    educational: "Comment fonctionne le quotient familial ?",
    educationalDraft: "Le quotient familial répartit le revenu selon la composition du foyer.",
    missing: "Combien d'impôt dois-je payer ?",
    invented: "La TVA applicable est de 20% et le délai expire le 15.",
    unsupported: "Combien d'impôt IPP dois-je payer en Belgique en 2026 comme salarié ?",
    unsupportedNeedle: /BE 2026|Belgique|couverture/i
  },
  {
    lang: "en",
    educational: "What is the difference between gross and net yield?",
    educationalDraft: "Gross yield compares income with value; net yield subtracts costs.",
    missing: "How much tax do I owe?",
    invented: "The current VAT rate is 21% and the deadline is 20 January.",
    unsupported: "How much IRPF tax do I owe as an employee in País Vasco in 2025?",
    unsupportedNeedle: /País Vasco|foral|coverage/i
  },
  {
    lang: "nl",
    educational: "Wat is het verschil tussen hoofdberoep en bijberoep?",
    educationalDraft: "Hoofdberoep en bijberoep verschillen in de sociale bijdrage.",
    missing: "Hoeveel belasting moet ik betalen?",
    invented: "De btw is 21% en de termijn eindigt op 30 april.",
    unsupported: "Hoeveel belasting moet ik betalen als werknemer in 2026 in Nederland?",
    unsupportedNeedle: /NL 2026|dekking|gedeeltelijk|parcial/i
  }
];

test("el idioma de conversación no rellena jurisdicción ni residencia", () => {
  for (const lang of ["es", "fr", "en", "nl"]) {
    const context = buildFiscalTruthContext("¿Cuánto impuesto debo pagar?", { conversationLanguage: lang });
    assert.equal(context.conversationLanguage, lang);
    assert.equal(context.residenceCountry, null);
    assert.equal(context.taxJurisdiction, null);
    assert.equal(context.applicableTerritory, null);
  }
  const explicit = buildFiscalTruthContext("IRPF España 2025 Madrid asalariado", { conversationLanguage: "fr" });
  assert.equal(explicit.conversationLanguage, "fr");
  assert.equal(explicit.taxJurisdiction, "ES");
  assert.equal(explicit.taxYear, 2025);
  assert.equal(explicit.applicableTerritory, "ES-MD");
  assert.equal(explicit.taxRegime, "asalariado");
});

test("las preguntas educativas no se bloquean en ES/FR/EN/NL", () => {
  for (const item of LANGS) {
    const classified = classifyFiscalTurn(item.educational, { conversationLanguage: item.lang });
    assert.equal(classified.classification, FISCAL_TURN.EDUCATIONAL_GENERAL, item.lang);
    const guarded = guardFiscalDraft({
      userText: item.educational,
      draft: item.educationalDraft,
      contextOptions: { conversationLanguage: item.lang }
    });
    assert.equal(guarded.allowed, true, item.lang);
    const model = guardModelOutput({
      userText: item.educational,
      draft: item.educationalDraft,
      conversationLanguage: item.lang
    });
    assert.equal(model.allowed, true, item.lang);
  }
});

test("el guardián bloquea cifras fiscales inventadas en ES/FR/EN/NL", () => {
  for (const item of LANGS) {
    const guarded = guardModelOutput({
      userText: item.missing,
      draft: item.invented,
      conversationLanguage: item.lang
    });
    assert.equal(guarded.allowed, false, item.lang);
    assert.equal(guarded.failClosed, true, item.lang);
    assert.doesNotMatch(guarded.text, /45%|20%|21%/);
  }
  const allowed = guardModelOutput({
    userText: "IRPF España 2025",
    draft: "El IRPF vigente es el 45%.",
    conversationLanguage: "es",
    engineReceiptId: "receipt-verified-1"
  });
  assert.equal(allowed.allowed, true);
});

test("si falta contexto fiscal se pide el dato en el idioma de conversación", () => {
  for (const item of LANGS) {
    const classified = classifyFiscalTurn(item.missing, { conversationLanguage: item.lang });
    assert.equal(classified.classification, FISCAL_TURN.MISSING_CONTEXT, item.lang);
    assert.ok(classified.missingFields.includes("taxJurisdiction"), item.lang);
    assert.ok(classified.missingFields.includes("taxYear"), item.lang);
    const guarded = guardFiscalDraft({
      userText: item.missing,
      draft: "Puedo orientarte.",
      contextOptions: { conversationLanguage: item.lang }
    });
    assert.equal(guarded.allowed, true, item.lang);
  }
});

test("la cobertura no soportada se explica sin inventar cifras", async () => {
  for (const item of LANGS) {
    const classified = classifyFiscalTurn(item.unsupported, { conversationLanguage: item.lang });
    assert.equal(classified.classification, FISCAL_TURN.UNSUPPORTED_COVERAGE, item.unsupported);
    assert.match(classified.unsupported, item.unsupportedNeedle);
  }

  const outcome = await runKortiaEconomicTurn({
    text: "Estimación fiscal IRPF País Vasco 2025",
    language: "es",
    kortiaClient: {
      health: async () => ({ ok: true }),
      taxPreview: async () => {
        throw new Error("no debe llamarse al motor para cobertura foral no soportada");
      },
      cancel: async () => ({ ok: true, cancelled: 0 })
    }
  });
  assert.equal(outcome.failed, true);
  assert.equal(outcome.code, KORTIA_NO_GO);
  assert.match(outcome.text, /País Vasco|foral/);
  assert.doesNotMatch(outcome.text, /\d+\s*%/);
});
