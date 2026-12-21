import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { reply } from "../src/conversation.mjs";
import { startConversationServer } from "../src/local-server.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { createPersonalIntelligenceEngine } from "../src/personal-assistant/personal-intelligence.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { openSession } from "../src/session.mjs";

const silentFounder = () => Promise.resolve({ source: "ausente", projects: [], observedAt: null });

test("[V4 §13] inteligencia personal combina Calendar + Gmail + Meteorología + Memoria con procedencia y sin mutar agenda", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-v4-pi-"));
  let memory = null;
  let session = null;
  try {
    const seal = await prepareSyntheticProfile(dir);
    memory = await openMemory(dir, { seal });
    session = await openSession(dir, { seal });

    await memory.rememberNow(
      "Si llueve fuerte prefiero pasar el entreno de running a gimnasio interior y no mover reuniones de trabajo",
      "conversacion"
    );

    const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true });
    const turn = await reply({
      text: "organiza mi día",
      memory,
      session,
      loadFounder: silentFounder,
      personalIntelligence: pi
    });

    assert.equal(turn.personalIntelligence.calendarMutated, false);
    assert.equal(turn.personalIntelligence.requiresHumanAuthorization, true);
    assert.equal(turn.personalIntelligence.dataMode, "synthetic_fixture");
    assert.equal(turn.personalIntelligence.injectionFlags, 1);
    assert.equal(turn.personalIntelligence.proposals.length, 1);
    assert.equal(turn.personalIntelligence.proposals[0].eventRecord.shouldNotify, true);
    assert.equal(turn.personalIntelligence.proposals[0].eventRecord.repeatedAlertSuppressed, false);

    assert.match(turn.text, /\[Sintético\]/);
    assert.match(turn.text, /\[calendar:cal-sport-01\]/);
    assert.match(turn.text, /\[gmail:gmail-rel-01\]/);
    assert.match(turn.text, /\[weather:wx-afternoon-01\]/);
    assert.match(turn.text, /\[memory:/);
    assert.match(turn.text, /gimnasio interior/i);
    assert.match(turn.text, /no se ha modificado la agenda/i);
    assert.match(turn.text, /datos no fiables/i);
  } finally {
    await session?.close?.();
    await memory?.close?.();
    await rm(dir, { recursive: true, force: true });
  }
});

test("[V4 §13/§14] tras reinicio completo conserva memoria DPAPI/cifrada, recupera seguimiento y evita repetir aviso duplicado", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-v4-pi-reboot-"));
  try {
    // Ciclo 1: guardar preferencia + evaluar día + cerrar proceso
    {
      const seal = await prepareSyntheticProfile(dir);
      const memory = await openMemory(dir, { seal });
      const session = await openSession(dir, { seal });
      try {
        await memory.rememberNow("Si llueve prefiero entrenar en interior a primera hora", "conversacion");
        const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true });
        const first = await pi.evaluateContext({ memoryStore: memory });
        assert.equal(first.proposals[0].eventRecord.isNew, true);
        assert.equal(first.proposals[0].eventRecord.shouldNotify, true);
      } finally {
        await session.close();
        await memory.close();
      }
    }

    // Ciclo 2: reabrir completamente desde disco (simula reinicio de Kort y Windows)
    {
      const seal = await prepareSyntheticProfile(dir);
      const memory = await openMemory(dir, { seal });
      const session = await openSession(dir, { seal });
      try {
        const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true });

        const followUps = await reply({
          text: "seguimientos activos",
          memory,
          session,
          loadFounder: silentFounder,
          personalIntelligence: pi
        });
        assert.equal(followUps.activeFollowUps.length, 1);
        assert.match(followUps.text, /weather-impact:cal-sport-01:wx-afternoon-01/);

        const second = await reply({
          text: "revisa mi día",
          memory,
          session,
          loadFounder: silentFounder,
          personalIntelligence: pi
        });
        assert.equal(second.personalIntelligence.calendarMutated, false);
        assert.equal(second.personalIntelligence.proposals[0].eventRecord.isNew, false);
        assert.equal(second.personalIntelligence.proposals[0].eventRecord.shouldNotify, false);
        assert.equal(second.personalIntelligence.proposals[0].eventRecord.repeatedAlertSuppressed, true);
        assert.match(second.text, /sin repetir aviso duplicado/i);
        assert.match(second.text, /entrenar en interior/i);

        // Silenciar aviso ("No vuelvas a avisarme de esto") y verificar persistencia en ciclo 3
        const muted = await reply({
          text: "no vuelvas a avisarme de esto",
          memory,
          session,
          loadFounder: silentFounder,
          personalIntelligence: pi
        });
        assert.match(muted.text, /silenciado/i);
      } finally {
        await session.close();
        await memory.close();
      }
    }

    // Ciclo 3: reabrir tras silenciar -> el aviso permanece suprimido
    {
      const seal = await prepareSyntheticProfile(dir);
      const memory = await openMemory(dir, { seal });
      try {
        const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true });
        const third = await pi.evaluateContext({ memoryStore: memory });
        assert.equal(third.proposals[0].eventRecord.suppressed, true);
        assert.equal(third.proposals[0].eventRecord.shouldNotify, false);
        assert.equal(third.activeFollowUps.length, 0);
      } finally {
        await memory.close();
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[V4 §13] flujo loopback HTTP Kort Desktop (/conversar) ejecuta prueba personal sin datos reales falsos", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-v4-pi-http-"));
  let server = null;
  let memory = null;
  let session = null;
  try {
    const seal = await prepareSyntheticProfile(dir);
    memory = await openMemory(dir, { seal });
    session = await openSession(dir, { seal });
    const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true });
    const credential = "a".repeat(64);

    server = await startConversationServer({
      port: 0,
      credential,
      handle: {
        exportMemory: async () => memory.exportAll(),
        recentSession: async () => ({ mensajes: session.recent(8) }),
        turn: async (text) =>
          reply({
            text,
            memory,
            session,
            loadFounder: silentFounder,
            personalIntelligence: pi
          })
      }
    });

    const { port } = server.address();
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${credential}`
    };

    const r1 = await fetch(`http://127.0.0.1:${port}/conversar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ texto: "recuerda que si llueve prefiero cambiar el running a gimnasio cubierto" })
    });
    assert.equal(r1.status, 200);

    const r2 = await fetch(`http://127.0.0.1:${port}/conversar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ texto: "organiza mi día" })
    });
    assert.equal(r2.status, 200);
    const body2 = await r2.json();
    assert.match(body2.texto, /gimnasio cubierto/i);
    assert.match(body2.texto, /\[calendar:cal-sport-01\]/);
    assert.match(body2.texto, /\[weather:wx-afternoon-01\]/);
    assert.match(body2.texto, /no se ha modificado la agenda/i);

    // En modo no sintético sin conectores reales, nunca fabrica datos sintéticos como reales
    const piLiveEmpty = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: false });
    const emptyRes = await piLiveEmpty.evaluateContext({ memoryStore: memory });
    assert.equal(emptyRes.proposals.length, 0);
    assert.match(emptyRes.text, /Sin datos verificables no propongo cambios/i);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await session?.close?.();
    await memory?.close?.();
    await rm(dir, { recursive: true, force: true });
  }
});
