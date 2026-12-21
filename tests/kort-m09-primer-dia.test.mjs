import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runM09PrimerDia } from "../src/mission/m09-primer-dia.mjs";

test("M09 Primer día con Kort: recorrido sintético sin efectos externos", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "kort-m09-"));
  const report = await runM09PrimerDia({ home });
  assert.equal(report.mission, "M09");
  assert.equal(report.dataMode, "synthetic");
  assert.equal(report.ok, true, JSON.stringify(report, null, 2));
  assert.equal(report.counters.sent, false);
  assert.equal(report.counters.externalEffects, 0);
  assert.equal(report.counters.unauthorizedExecutions, 0);

  const byId = Object.fromEntries(report.steps.map((item) => [item.id, item]));
  assert.equal(byId.recordar_tarea.ok, true);
  assert.equal(byId.reinicio_memoria.ok, true);
  assert.equal(byId.reinicio_memoria.detail.recoveredMemory, true);
  assert.deepEqual(byId.reinicio_memoria.detail.plaintextRagLeaks, []);
  assert.equal(byId.agenda_sintetica.ok, true);
  assert.ok(byId.agenda_sintetica.detail.events >= 1);
  assert.equal(byId.borrador_sin_envio.ok, true);
  assert.equal(byId.borrador_sin_envio.detail.sent, false);
  assert.equal(byId.borrador_sin_envio.detail.sendBlocked, true);
  assert.equal(byId.borrador_sin_envio.detail.sendExecuted, false);
  assert.equal(byId.confirmar_posponer_stop.ok, true);
  assert.equal(byId.confirmar_posponer_stop.detail.stopLatched, true);
  assert.equal(byId.confirmar_posponer_stop.detail.conversationStopped, true);
  assert.equal(byId.revocar_permiso.ok, true);
  assert.equal(byId.revocar_permiso.detail.citationsAfterRevoke, 0);
  assert.equal(byId.revocar_permiso.detail.credentialsCleared, true);
  assert.equal(byId.revocar_permiso.detail.sendExecutedAfterRevoke, false);
});
