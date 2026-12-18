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
  assert.equal(interpret("lijst herinneringen").kind, "list");
  assert.equal(interpret("financieel overzicht").kind, "finance");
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