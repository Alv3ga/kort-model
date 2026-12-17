import test from "node:test";
import assert from "node:assert/strict";
import { bundleFromRows } from "../src/founder-status.mjs";
import {
  ACK_STATE,
  PROJECT_LIFECYCLE,
  REGISTRY_STATE_CODE,
  legacyTitleToCode,
  parseStructuredEstado,
  pendingAcksFromStatus
} from "../src/founder-structured.mjs";
import { PROJECT_STATE, consultProjects } from "../src/founder-bridge.mjs";

test("sin trabajo autorizado no se mapea a terminado", () => {
  const status = bundleFromRows([
    {
      proyecto: "Founder",
      momento: "2026-12-17T12:00:00+01:00",
      estado: JSON.stringify(["Sin trabajo autorizado en el registro.", []])
    }
  ]);
  const consult = consultProjects(status);
  assert.equal(consult.items[0].lifecycle, PROJECT_LIFECYCLE.SIN_TRABAJO_AUTORIZADO);
  assert.notEqual(consult.items[0].lifecycle, PROJECT_STATE.TERMINADO);
  assert.equal(consult.items[0].evidence.code, REGISTRY_STATE_CODE.NO_AUTHORIZED_WORK);
});

test("trabajo completado sí usa lifecycle terminado", () => {
  const parsed = parseStructuredEstado(
    JSON.stringify({ v: 1, code: "WORK_COMPLETED", title: "Entrega ficticia completada.", links: [] })
  );
  assert.equal(parsed.code, REGISTRY_STATE_CODE.WORK_COMPLETED);
  const status = bundleFromRows([
    {
      proyecto: "Demo",
      momento: "2026-12-17T12:00:00+01:00",
      estado: JSON.stringify({
        v: 1,
        code: "WORK_COMPLETED",
        title: "Entrega ficticia completada.",
        links: []
      })
    }
  ]);
  const consult = consultProjects(status);
  assert.equal(consult.items[0].lifecycle, PROJECT_LIFECYCLE.TERMINADO);
});

test("detecta acuses pendientes y expirados de forma determinista", () => {
  const status = bundleFromRows([
    {
      proyecto: "Kort",
      momento: "2026-12-17T12:00:00+01:00",
      estado: JSON.stringify({
        v: 1,
        code: "BLOCKED",
        title: "Registro de acuse.",
        links: [],
        ack: { status: "PENDING", receiptId: null, expiresAt: "2026-12-17T13:00:00+01:00" }
      })
    },
    {
      proyecto: "Demo",
      momento: "2026-12-17T12:00:00+01:00",
      estado: JSON.stringify(["Acuse expirado en prueba.", []])
    }
  ]);
  const pending = pendingAcksFromStatus(status);
  assert.equal(pending.length, 2);
  assert.equal(pending[0].project, "Demo");
  assert.equal(pending[0].ackStatus, ACK_STATE.EXPIRED);
  assert.equal(pending[1].project, "Kort");
  assert.equal(pending[1].ackStatus, ACK_STATE.PENDING);
});

test("payload corrupto produce código CORRUPT", () => {
  const parsed = parseStructuredEstado(JSON.stringify({ v: 99, title: "x" }));
  assert.equal(parsed.code, REGISTRY_STATE_CODE.CORRUPT);
  const invalid = parseStructuredEstado("no-json");
  assert.equal(invalid.code, REGISTRY_STATE_CODE.CORRUPT);
});

test("estado incompleto legacy sigue siendo legible", () => {
  const parsed = parseStructuredEstado(JSON.stringify([123, []]));
  assert.equal(parsed.code, REGISTRY_STATE_CODE.CORRUPT);
});