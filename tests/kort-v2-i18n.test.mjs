import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { formatFinanceBrief, createFinanceBrief } from "../src/finance-brief.mjs";
import { interpret } from "../src/intents.mjs";
import { verifyCatalogIntegrity, t } from "../src/i18n/index.mjs";
import { createKortContext, FOUNDER_UNVERIFIED } from "../src/kort-context.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";

test("integridad i18n es/fr/nl sin claves huérfanas", () => {
  const problems = verifyCatalogIntegrity();
  assert.deepEqual(problems, []);
});

test("intenciones fr y nl deterministas", () => {
  assert.equal(interpret("souviens-toi que je préfère le matin").kind, "remember");
  assert.equal(interpret("rappelle-toi que demain est important").kind, "remember");
  assert.equal(interpret("retiens cette préférence").kind, "remember");
  assert.equal(interpret("mémorise le nouveau créneau").kind, "remember");
  assert.equal(interpret("lijst herinneringen").kind, "list");
  assert.equal(interpret("financieel overzicht").kind, "finance");
});

test("intenciones en y paridad de catálogo activo", () => {
  assert.equal(interpret("remember that I prefer mornings").kind, "remember");
  assert.equal(interpret("save that my timezone is UTC").kind, "remember");
  assert.equal(interpret("list memories").kind, "list");
  assert.equal(interpret("finance summary").kind, "finance");
  assert.equal(interpret("learn rule: greeting -> say hello politely").kind, "rule-learn");
  assert.match(t("desktop.ui.placeholder", "en"), /Write to Kort/i);
});

test("cambio de idioma en caliente conserva memoria", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-i18n-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const ctx = createKortContext({ memory, session, founder: FOUNDER_UNVERIFIED, language: "es" });
  await ctx.turn("recuerda clave i18n");
  ctx.setLanguage("fr");
  const listed = await ctx.turn("liste les souvenirs");
  assert.match(listed.text, /enregistré|i18n|souvenir/i);
  await memory.close();
  await session.close();
});

test("cabeceras finance-brief en es/en/fr/nl", () => {
  const brief = createFinanceBrief({
    current: {
      asOf: "2026-01-01",
      currency: "EUR",
      assets: [{ id: "a1", label: "Cuenta", amountCents: 10000, source: "demo" }],
      liabilities: []
    },
    previous: {
      asOf: "2025-12-01",
      currency: "EUR",
      assets: [{ id: "a1", label: "Cuenta", amountCents: 9000, source: "demo" }],
      liabilities: []
    }
  });
  assert.match(formatFinanceBrief(brief, { locale: "es-ES", language: "es" }), /Resumen verificable/);
  assert.match(formatFinanceBrief(brief, { locale: "en-GB", language: "en" }), /Verifiable summary/);
  assert.match(formatFinanceBrief(brief, { locale: "fr-FR", language: "fr" }), /Résumé vérifiable/);
  assert.match(formatFinanceBrief(brief, { locale: "nl-NL", language: "nl" }), /Verifieerbaar overzicht/);
});

test("glosario financiero por jurisdicción y abstención", () => {
  const brief = createFinanceBrief({
    current: {
      asOf: "2026-01-01",
      currency: "EUR",
      assets: [{ id: "a1", label: "Cuenta", amountCents: 10000, source: "demo" }],
      liabilities: []
    }
  });
  const fr = formatFinanceBrief(brief, { locale: "fr-FR" });
  assert.match(fr, /Actifs/);
  const unknown = formatFinanceBrief(brief, { locale: "xx-YY", requireGlossary: true });
  assert.match(unknown, /norma local|jurisdicción|infiero/i);
});

test("traducciones UI básicas", () => {
  assert.match(t("desktop.inbox.empty", "nl"), /leeg/i);
});