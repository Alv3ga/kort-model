import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createKortContext, FOUNDER_UNVERIFIED } from "../src/kort-context.mjs";
import { createStubProvider } from "../src/model-provider.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openProceduralRules, RULE_PURGE_REDACTED } from "../src/procedural-rules-store.mjs";
import { openSession } from "../src/session.mjs";

test("vigencia bitemporal oculta recuerdos expirados sin borrar historial", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-bi-"));
  let tick = 0;
  const memory = await openMemory(dir, {
    now: () => `2026-01-0${++tick}T12:00:00.000Z`
  });
  const saved = await memory.remember("promoción enero", "conversacion", {
    validFrom: "2026-01-01T00:00:00.000Z",
    validTo: "2026-01-02T23:59:59.000Z"
  });
  assert.equal(memory.listAt("2026-01-01T12:00:00.000Z").length, 1);
  assert.equal(memory.listAt("2026-01-05T12:00:00.000Z").length, 0);
  const expired = await memory.expire(saved.memory.id, "2026-01-02T23:59:59.000Z");
  assert.equal(expired.receipt.estado, "confirmada");
  assert.ok(memory.history(saved.memory.id).historial.length >= 2);
  await memory.close();
});

test("reglas procedimentales portables al cambiar de modelo", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-rules-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const rules = await openProceduralRules(dir);
  await rules.learnFromCorrection({
    namespace: "personal",
    trigger: "saludo formal",
    instruction: "responde con buenos días sin exagerar"
  });
  const ctxA = createKortContext({
    memory,
    session,
    founder: FOUNDER_UNVERIFIED,
    proceduralRules: rules,
    modelProvider: createStubProvider({ text: "hola A" })
  });
  const chatA = await ctxA.turn("charla libre hola");
  assert.equal(chatA.modelUsed, true);
  const ctxB = createKortContext({
    memory,
    session,
    founder: FOUNDER_UNVERIFIED,
    proceduralRules: rules,
    modelProvider: createStubProvider({ id: "stub-2", text: "hola B" })
  });
  const chatB = await ctxB.turn("charla libre otra vez");
  assert.match(chatB.text, /hola B/);
  const exported = rules.exportAll();
  assert.ok(exported.rules.some((r) => r.instruction.includes("buenos días")));
  await rules.close();
  await memory.close();
  await session.close();
});

test("purga de regla elimina historial y recibos asociados", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-rules-purge-"));
  const rules = await openProceduralRules(dir);
  const learned = await rules.learnFromCorrection({
    namespace: "personal",
    trigger: "saludo",
    instruction: "responde con buenos días"
  });
  const id = learned.rule.id;
  await rules.purgeRuleData(id);
  await rules.close();
  const reopened = await openProceduralRules(dir);
  const exported = reopened.exportAll();
  const purged = exported.rules.find((r) => r.id === id);
  assert.equal(purged.instruction, RULE_PURGE_REDACTED);
  assert.ok(purged.historial.every((h) => h.instruction === RULE_PURGE_REDACTED));
  assert.ok(exported.receipts.filter((r) => r.recuerdoId === id).every((r) => r.detalle === RULE_PURGE_REDACTED));
  await reopened.close();
});