import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { reply } from "../src/conversation.mjs";
import { bundleFromRows, OBSERVER_STALE_MS } from "../src/founder-status.mjs";
import { answerExperienceQuestion, EXPERIENCE_QUESTION, neverConfirmExecutionWithoutReceipt } from "../src/founder-experience.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";

const freshRows = [
  {
    proyecto: "Founder",
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Revisar el estado de autorización en Founder.", []])
  },
  {
    proyecto: "Kort",
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Falta un acuse.", []])
  },
  {
    proyecto: "Demo",
    momento: "2026-12-17T11:00:00+01:00",
    estado: JSON.stringify(["Checks CI fallidos en la rama ficticia.", []])
  }
];

function freshStatus() {
  return bundleFromRows(freshRows);
}

const QUESTIONS = [
  { text: "¿Cómo van mis proyectos?", id: EXPERIENCE_QUESTION.PROJECTS, pattern: /evidencia/ },
  { text: "¿Qué está bloqueado?", id: EXPERIENCE_QUESTION.BLOCKED, pattern: /compuerta_humana|acuse_pendiente/ },
  { text: "¿Qué necesita mi autorización?", id: EXPERIENCE_QUESTION.AUTHORIZATION, pattern: /esperando autorización|acuse_pending/i },
  { text: "¿Qué ha cambiado desde ayer?", id: EXPERIENCE_QUESTION.CHANGES, pattern: /2026-12-17/ },
  { text: "¿Qué me recomiendas hacer ahora?", id: EXPERIENCE_QUESTION.RECOMMEND, pattern: /Motivo:/ }
];

test("cinco preguntas clave responden con evidencia en datos frescos", () => {
  const status = freshStatus();
  const now = Date.parse("2026-12-17T12:30:00+01:00");
  for (const q of QUESTIONS) {
    const answer = answerExperienceQuestion(q.id, status, { now });
    assert.equal(answer.abstain, false, q.text);
    assert.ok(answer.evidence.length >= 1, q.text);
    assert.match(answer.text, q.pattern);
    assert.equal(answer.stale, false);
    if (answer.delegationDraft) {
      assert.equal(answer.delegationDraft.dispatch, false);
      assert.equal(answer.delegationDraft.requiresHumanAuthorization, true);
    }
  }
});

test("datos obsoletos marcan stale y advierten antigüedad", () => {
  const status = freshStatus();
  const now = Date.parse("2026-12-17T20:00:00+01:00");
  const answer = answerExperienceQuestion(EXPERIENCE_QUESTION.PROJECTS, status, { now });
  assert.equal(answer.stale, true);
  assert.match(answer.text, /datos antiguos/i);
  assert.ok(answer.ageMs > OBSERVER_STALE_MS);
});

test("sin registro -> abstención limpia", () => {
  const answer = answerExperienceQuestion(EXPERIENCE_QUESTION.PROJECTS, {
    source: "ausente",
    title: "El observador local no está.",
    projects: {},
    history: []
  });
  assert.equal(answer.abstain, true);
  assert.match(answer.text, /Me abstengo/);
  assert.equal(answer.evidence.length, 0);
});

test("delegación en conversación nunca confirma ejecución sin recibo", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-exp-delegate-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const turn = await reply({
    text: "¿Qué necesita mi autorización?",
    memory,
    session,
    founder: freshStatus()
  });
  assert.equal(turn.receipt?.estado, "fallida");
  assert.ok(neverConfirmExecutionWithoutReceipt(turn.receipt));
  assert.match(turn.text, /requiresHumanAuthorization: true/);
  assert.doesNotMatch(turn.text, /ejecutad[oa] en founder/i);
  await memory.close();
  await session.close();
});

test("end-to-end conversacional para las cinco preguntas", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-exp-e2e-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const now = Date.parse("2026-12-17T12:30:00+01:00");
  for (const q of QUESTIONS) {
    const turn = await reply({ text: q.text, memory, session, founder: freshStatus(), now });
    assert.match(turn.text, /evidencia|bloque|autoriz|cambiad|recomienda|Me abstengo/i);
  }
  await memory.close();
  await session.close();
});