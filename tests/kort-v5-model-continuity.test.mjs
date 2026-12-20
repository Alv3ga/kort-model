import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { createPersonalIntelligenceEngine } from "../src/personal-assistant/personal-intelligence.mjs";
import { routeLocalModel, DAILY_LOCAL_MODEL, ON_DEMAND_LOCAL_MODEL } from "../src/llm/local-model-router.mjs";
import { createKortStateMachine } from "../src/kort-identity/state-event-contract.mjs";

test("[V5] cambiar de modelo conserva memoria, identidad y acontecimientos", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-v5-model-"));
  try {
    const seal = await prepareSyntheticProfile(dir);
    const memory = await openMemory(dir, { seal });
    const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true, seal });
    const identity = createKortStateMachine({ origin: "runtime_simulado", signalProvenance: "simulado" });
    try {
      await memory.rememberNow("prefiero entrenar en interior si llueve", "conversacion");
      await pi.evaluateContext({ memoryStore: memory });
      const beforeEvents = (await pi.getEventStore()).listAll();
      assert.equal(beforeEvents.length >= 1, true);
      const beforeId = beforeEvents[0].id;
      const boot = identity.snapshot();

      const daily = routeLocalModel({ text: "hola", model: DAILY_LOCAL_MODEL });
      const onDemand = routeLocalModel({
        text: "usa el modelo grande",
        demand8b: true,
        installed: [DAILY_LOCAL_MODEL, ON_DEMAND_LOCAL_MODEL],
        resident: [daily.model]
      });
      assert.equal(daily.model, DAILY_LOCAL_MODEL);
      assert.equal(onDemand.model, ON_DEMAND_LOCAL_MODEL);

      await memory.close();
      const reopened = await openMemory(dir, { seal });
      const pi2 = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true, seal });
      const listed = reopened.list();
      assert.equal(listed.some((item) => /interior si llueve/.test(item.valor)), true);
      const afterEvents = (await pi2.getEventStore()).listAll();
      assert.equal(afterEvents.some((evt) => evt.id === beforeId), true);
      assert.equal(identity.snapshot().state, boot.state);
      assert.deepEqual(identity.snapshot().canonicalStates, boot.canonicalStates);
      await reopened.close();
    } finally {
      try { await memory.close(); } catch { /* already closed */ }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
