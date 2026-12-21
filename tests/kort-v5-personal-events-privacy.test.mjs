import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";
import { createPersonalIntelligenceEngine } from "../src/personal-assistant/personal-intelligence.mjs";
import { openPersonalEventStore } from "../src/personal-assistant/events/event-store.mjs";
import { createPrivacyCoordinator } from "../src/privacy/index.mjs";
import { isSealed } from "../src/seal.mjs";
import { reply } from "../src/conversation.mjs";

const NEEDLE = "Entreno running en el parque";
const silentFounder = () => Promise.resolve({ source: "ausente", projects: [], observedAt: null });

test("[P0] personal-events queda cifrado y sin summary/context en claro", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-v5-events-seal-"));
  try {
    const seal = await prepareSyntheticProfile(dir);
    const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true, seal });
    const memory = await openMemory(dir, { seal });
    try {
      await pi.evaluateContext({ memoryStore: memory });
      const file = path.join(dir, "personal-events.json");
      const bytes = await readFile(file);
      assert.equal(isSealed(bytes), true);
      const raw = bytes.toString("utf8");
      assert.equal(raw.includes(NEEDLE), false);
      assert.equal(raw.includes("Lluvia afecta"), false);
      assert.equal(raw.includes("weather-impact"), false);
      const store = await openPersonalEventStore({ dir, key: seal.key, sealed: true });
      assert.equal(store.listAll().length >= 1, true);
      assert.match(store.listAll()[0].summary, /Lluvia afecta/);
    } finally {
      await memory.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[P0] purga y olvido limpian acontecimientos derivados y suppressedKeys", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-v5-events-purge-"));
  try {
    const seal = await prepareSyntheticProfile(dir);
    const memory = await openMemory(dir, { seal });
    const session = await openSession(dir, { seal });
    const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true, seal });
    const privacy = await createPrivacyCoordinator({ home: dir, seal });
    try {
      const remembered = await memory.rememberNow(
        "Si llueve fuerte prefiero pasar el entreno de running a gimnasio interior",
        "conversacion"
      );
      await pi.evaluateContext({ memoryStore: memory });
      const store = await pi.getEventStore();
      assert.equal(store.listAll().length >= 1, true);
      await store.suppress(store.listAll()[0].dedupKey, "prueba");
      assert.equal(store.isSuppressed(store.listAll()[0].dedupKey), true);

      const forgotten = await reply({
        text: `olvida el recuerdo ${remembered.memory.id}`,
        memory,
        session,
        loadFounder: silentFounder,
        personalIntelligence: pi,
        privacyCoordinator: privacy,
        seal
      });
      assert.match(forgotten.text, /borrado lógico|He aplicado/i);

      const purged = await privacy.purge({
        kind: "topic",
        topic: "Lluvia afecta",
        needles: ["Lluvia afecta", NEEDLE, "weather-impact"]
      });
      assert.equal(purged.purgeComplete, true);
      const reopened = await openPersonalEventStore({ dir, key: seal.key, sealed: true });
      assert.equal(reopened.listAll().length, 0);
      assert.equal(reopened.isSuppressed("weather-impact:cal-sport-01:wx-afternoon-01"), false);
      const bytes = await readFile(path.join(dir, "personal-events.json"));
      assert.equal(bytes.toString("utf8").includes("Lluvia afecta"), false);
    } finally {
      await session.close();
      await memory.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
