import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { reply } from "../src/conversation.mjs";
import { bundleFromRows } from "../src/founder-status.mjs";
import { createKortContext, FOUNDER_UNVERIFIED } from "../src/kort-context.mjs";
import { createStubProvider } from "../src/model-provider.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";

const founderStatus = bundleFromRows([
  {
    proyecto: "Founder",
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Revisar el estado de autorización en Founder.", []])
  },
  {
    proyecto: "Kort",
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Falta un acuse.", []])
  }
]);

async function openCtx(dir, founder = founderStatus) {
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  return {
    memory,
    session,
    ctx: createKortContext({
      memory,
      session,
      founder,
      modelProvider: createStubProvider({ text: "stub" })
    })
  };
}

test("conversación, memoria y recibos tras reinicio con puente Founder", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-founder-bidi-"));
  let { memory, session, ctx } = await openCtx(dir);
  const saved = await ctx.turn("recuerda prioridad ficticia verde");
  assert.equal(saved.receipt.estado, "confirmada");
  const blockers = await ctx.turn("qué está bloqueado");
  assert.match(blockers.text, /compuerta_humana/);
  assert.match(blockers.text, /acuse_pendiente/);
  await memory.close();
  await session.close();

  ({ memory, session, ctx } = await openCtx(dir));
  const listed = await ctx.turn("enséñame lo que has guardado");
  assert.match(listed.text, /verde/);
  assert.equal(memory.exportAll().receipts.filter(r => r.estado === "confirmada").length, 1);
  await memory.close();
  await session.close();
});

test("borrador de delegación deja recibo fallido y no despacha", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-founder-delegate-"));
  const { memory, session } = await openCtx(dir);
  const turn = await reply({
    text: "prepara borrador de delegación para Founder sobre revisar autorización",
    memory,
    session,
    founder: founderStatus
  });
  assert.equal(turn.receipt.estado, "fallida");
  assert.equal(turn.receipt.accion, "delegar");
  assert.match(turn.text, /dispatch: false/);
  assert.match(turn.text, /requiresHumanApproval: true/);
  assert.doesNotMatch(turn.text, /despachado desde Kort/i);
  await memory.close();
  await session.close();
});

test("cambio de proveedor no rompe consultas del puente", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-founder-provider-"));
  const { memory, session } = await openCtx(dir);
  const input = { memory, session, founder: FOUNDER_UNVERIFIED };
  const sinModelo = await reply({ ...input, text: "consulta proyectos", modelProvider: null });
  assert.match(sinModelo.text, /solo lectura/);
  const conStub = await reply({
    ...input,
    text: "prioridades recomendadas",
    founder: founderStatus,
    modelProvider: createStubProvider()
  });
  assert.match(conStub.text, /Prioridades recomendadas/);
  await memory.close();
  await session.close();
});