import test from "node:test";
import assert from "node:assert/strict";
import { createPersonalAssistant } from "../src/personal-assistant/index.mjs";
import { createFinanceBrief } from "../src/finance-brief.mjs";
import { runHarness } from "../src/harness.mjs";
import { createKortContext, FOUNDER_UNVERIFIED } from "../src/kort-context.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

test("núcleo común: harness + finance + personal assistant sin segundo panel", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-ext-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const ctx = createKortContext({ memory, session, founder: FOUNDER_UNVERIFIED });
  const harnessResult = await runHarness(
    [{
      id: "guardar-ext",
      texto: "recuerda que el dato ficticio es el color verde",
      modelo: false,
      fallo: false,
      recibo: "confirmada:guardar",
      contiene: ["He guardado"],
    }],
    (text) => ctx.turn(text),
  );
  assert.equal(harnessResult[0].ok, true);
  const finance = createFinanceBrief({
    current: {
      asOf: "2026-12-17",
      currency: "EUR",
      assets: [{ id: "a1", label: "Ficticio", source: "demo", amountCents: 1000 }],
      liabilities: [{ id: "l1", label: "Ficticio", source: "demo", amountCents: 200 }],
    },
  });
  assert.equal(finance.netWorthCents, 800);
  const personal = await createPersonalAssistant();
  const refresh = await personal.refresh();
  assert.ok(refresh.notifications);
  assert.ok(refresh.summary);
  await memory.close();
  await session.close();
});