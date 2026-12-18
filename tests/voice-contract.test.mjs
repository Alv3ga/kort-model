import test from "node:test";
import assert from "node:assert/strict";
import { bundleFromRows } from "../src/founder-status.mjs";
import {
  VOICE_STATE,
  createMockLocalSttAdapter,
  createMockLocalTtsAdapter,
  createVoiceSession,
  routeVoiceTranscript
} from "../src/voice-contract/index.mjs";

const statusRows = [
  {
    proyecto: "Founder",
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Revisar el estado de autorización en Founder.", []])
  }
];

function mockAudio(key) {
  return new TextEncoder().encode(`kort-mock:${key}`);
}

test("máquina de estados push-to-talk recorre idle→listening→thinking", async () => {
  const session = createVoiceSession({
    stt: createMockLocalSttAdapter(),
    tts: createMockLocalTtsAdapter()
  });
  assert.equal(session.getPrivacy().allowCloudAudio, false);
  assert.ok(session.pushToTalkStart());
  assert.equal(session.getState(), VOICE_STATE.LISTENING);
  assert.ok(session.pushToTalkEnd(mockAudio("utt-founder-projects")));
  assert.equal(session.getState(), VOICE_STATE.TRANSCRIBING);
  const text = await session.transcribe();
  assert.match(text, /proyectos/i);
  assert.equal(session.getState(), VOICE_STATE.THINKING);
});

test("acciones externas bloqueadas sin confirmación humana", () => {
  const session = createVoiceSession({
    stt: createMockLocalSttAdapter(),
    tts: createMockLocalTtsAdapter()
  });
  const action = session.proposeExternalAction({ kind: "accept_draft" });
  assert.equal(action.requiresHumanAuthorization, true);
  assert.equal(session.canDispatchExternal(), false);
  const conf = session.confirmExternalAction();
  assert.equal(conf.ok, true);
  assert.equal(session.canDispatchExternal(), true);
  assert.equal(conf.dispatched, false);
});

test("routeVoiceTranscript integra Founder con requiresHumanAuthorization", () => {
  const status = bundleFromRows(statusRows);
  const routed = routeVoiceTranscript("¿Cómo van mis proyectos?", status, {
    now: Date.parse("2026-12-17T12:30:00+01:00")
  });
  assert.equal(routed.kind, "founder_experience");
  assert.equal(routed.requiresHumanAuthorization, true);
  assert.match(routed.text, /evidencia/i);
});

test("routeVoiceTranscript clasifica modos focus/rest/available", () => {
  const status = bundleFromRows(statusRows);
  for (const [utterance, mode] of [
    ["modo concentración", "focus"],
    ["modo descanso", "rest"],
    ["modo disponible", "available"]
  ]) {
    const routed = routeVoiceTranscript(utterance, status);
    assert.equal(routed.kind, "operating_mode");
    assert.equal(routed.mode, mode);
  }
});

test("voz con efecto externo exige confirmación", () => {
  const status = bundleFromRows(statusRows);
  const routed = routeVoiceTranscript("acepta el borrador", status);
  assert.equal(routed.kind, "external_action_pending");
  assert.equal(routed.requiresHumanAuthorization, true);
});