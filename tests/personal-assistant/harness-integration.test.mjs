import test from "node:test";
import assert from "node:assert/strict";
import { createKortContext, FOUNDER_UNVERIFIED } from "../../src/kort-context.mjs";
import { openMemory } from "../../src/memory-store.mjs";
import { openSession } from "../../src/session.mjs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPersonalAssistant } from "../../src/personal-assistant/index.mjs";
import { createSyncContractSkeleton } from "../../src/personal-assistant/adapters/base.mjs";

test("asistente personal reutiliza memoria Kort sin panel independiente", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-pa-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const ctx = createKortContext({ memory, session, founder: FOUNDER_UNVERIFIED });
  const pa = await createPersonalAssistant();
  const turn = await ctx.turn("recuerda que prefiero avisos profesionales por la mañana");
  assert.equal(turn.receipt?.estado, "confirmada");
  const refreshed = await pa.refresh();
  assert.ok(refreshed.proposedEmailActions.length > 0);
  assert.equal(createSyncContractSkeleton().publicCloudPayload, "prohibido");
  await memory.close();
  await session.close();
});