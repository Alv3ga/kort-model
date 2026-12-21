import test from "node:test";
import assert from "node:assert/strict";
import { createKortRuntimeActions } from "../src/kort-runtime-actions.mjs";
import { createKortStateMachine } from "../src/kort-identity/state-event-contract.mjs";
import { createMockLocalSttAdapter, createMockLocalTtsAdapter, createLocalVoiceConversation } from "../src/voice/index.mjs";
import { resolveSignalProvenance } from "../src/kort-identity/signal-provenance.mjs";

test("[P0] apply() no pone realSignal true por defecto y exige origen", async () => {
  const runtime = createKortRuntimeActions({ ttsHoldMs: 10, synthetic: true });
  const boot = runtime.snapshot();
  assert.equal(boot.realSignal, false);
  assert.equal(boot.signalProvenance, "simulado");
  assert.ok(boot.origin);

  const spoken = await runtime.runAction("conversar", {
    sourceEvent: "http_conversar",
    sourceEventDone: "http_conversar"
  });
  assert.equal(spoken.estado.realSignal, false);
  assert.equal(spoken.estado.signalProvenance, "simulado");
});

test("[P0] ningún mock, fixture o simulación emite realSignal true", async () => {
  const locale = "es-ES";
  const runtime = createKortRuntimeActions({
    ttsHoldMs: 10,
    voice: createLocalVoiceConversation({
      locale,
      stt: createMockLocalSttAdapter({ locale }),
      tts: createMockLocalTtsAdapter({ locale, holdMs: 10 }),
      privacy: { localOnly: true, allowCloudAudio: false }
    }),
    uiaMode: "fixture",
    synthetic: true
  });

  const actions = ["salida_casa", "permiso_pendiente", "voz_ptt", "uia_guia", "stop"];
  for (const accion of actions) {
    const isolated = createKortRuntimeActions({
      ttsHoldMs: 10,
      voice: createLocalVoiceConversation({
        locale,
        stt: createMockLocalSttAdapter({ locale }),
        tts: createMockLocalTtsAdapter({ locale, holdMs: 10 }),
        privacy: { localOnly: true, allowCloudAudio: false }
      }),
      uiaMode: "fixture",
      synthetic: true
    });
    const result = await isolated.runAction(accion, { permisoId: "p0-mock" });
    assert.equal(result.estado.realSignal, false, accion);
    assert.notEqual(result.estado.signalProvenance, "real", accion);
  }
  void runtime;

  assert.throws(() => resolveSignalProvenance({
    origin: "fixture",
    sourceEvent: "fixture",
    signalProvenance: "simulado",
    realSignal: true
  }), /realSignal|mock|fixture|simulación/);
});

test("[P0] realSignal true solo con procedencia real y origen no simulado", () => {
  const machine = createKortStateMachine({
    origin: "mic_local",
    signalProvenance: "real"
  });
  const listening = machine.applySignal({
    state: "escucha",
    sourceEvent: "mic_open",
    origin: "mic_local",
    signalProvenance: "real",
    reason: "ptt_local",
    canInterrupt: true
  });
  assert.equal(listening.realSignal, true);
  assert.equal(listening.signalProvenance, "real");

  const simulated = machine.applySignal({
    state: "pensamiento",
    sourceEvent: "stt_fixture",
    origin: "stt_fixture",
    signalProvenance: "simulado",
    reason: "transcripcion_simulada",
    canInterrupt: true,
    force: true
  });
  assert.equal(simulated.realSignal, false);
  assert.equal(simulated.signalProvenance, "simulado");
});
