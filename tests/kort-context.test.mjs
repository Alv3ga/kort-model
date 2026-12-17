import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createKortContext, FOUNDER_UNVERIFIED } from "../src/kort-context.mjs";
import { createStubProvider } from "../src/model-provider.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";

test("recupera memoria tras reinicio con otro proveedor y conserva recibos", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-ctx-"));
  let memory = await openMemory(dir);
  let session = await openSession(dir);
  const first = createKortContext({
    memory,
    session,
    founder: FOUNDER_UNVERIFIED,
    modelProvider: createStubProvider({ text: "turno uno" })
  });
  const saved = await first.turn("recuerda color ficticio azul");
  assert.equal(saved.receipt.estado, "confirmada");
  await memory.close();
  await session.close();

  memory = await openMemory(dir);
  session = await openSession(dir);
  const second = createKortContext({
    memory,
    session,
    founder: FOUNDER_UNVERIFIED,
    modelProvider: createStubProvider({ id: "stub-otro", text: "turno dos" })
  });
  const listed = await second.turn("enséñame lo que has guardado");
  assert.match(listed.text, /azul/);
  const chat = await second.turn("hola de nuevo");
  assert.match(chat.text, /turno dos/);
  assert.equal(memory.exportAll().receipts[0].estado, "confirmada");
  await memory.close();
  await session.close();
});

test("Founder no verificado no afirma ejecución autorizada", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-ctx-founder-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const ctx = createKortContext({ memory, session, founder: FOUNDER_UNVERIFIED });
  const turn = await ctx.turn("estado de Founder");
  assert.match(turn.text, /Sin verificar/);
  assert.doesNotMatch(turn.text, /trabajo autorizado y en ejecución/);
  await memory.close();
  await session.close();
});