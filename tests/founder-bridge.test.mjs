import test from "node:test";
import assert from "node:assert/strict";
import {
  BLOCKER_KIND,
  PROJECT_STATE,
  analyzeFounderBridge,
  blockersFromStatus,
  consultProjects,
  prepareDelegationDraft,
  recommendPriorities
} from "../src/founder-bridge.mjs";
import { bundleFromRows } from "../src/founder-status.mjs";

const rows = [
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
    momento: "2026-12-17T12:00:00+01:00",
    estado: JSON.stringify(["Checks CI fallidos en la rama ficticia.", []])
  }
];

test("consulta proyectos y diferencia estados del ciclo de vida", () => {
  const status = bundleFromRows(rows);
  const consult = consultProjects(status);
  assert.equal(consult.readOnly, true);
  assert.equal(consult.items.length, 3);
  const founder = consult.items.find(item => item.name === "Founder");
  const demo = consult.items.find(item => item.name === "Demo");
  assert.equal(founder.lifecycle, PROJECT_STATE.ESPERANDO_AUTORIZACION);
  assert.equal(demo.lifecycle, PROJECT_STATE.EN_CURSO);
});

test("detecta bloqueos explícitos incluyendo compuerta humana y checks", () => {
  const status = bundleFromRows(rows);
  const blockers = blockersFromStatus(status);
  const kinds = blockers.map(item => item.kind);
  assert.ok(kinds.includes(BLOCKER_KIND.COMPUERTA_HUMANA));
  assert.ok(kinds.includes(BLOCKER_KIND.ACUSE_PENDIENTE));
  assert.ok(kinds.includes(BLOCKER_KIND.CHECKS_FALLIDOS));
});

test("marca ausente cuando el observador no está", () => {
  const blockers = blockersFromStatus({
    source: "ausente",
    title: "El observador local no está.",
    projects: {},
    history: []
  });
  assert.equal(blockers[0].kind, BLOCKER_KIND.DATOS_AUSENTES);
  assert.equal(blockers[0].state, PROJECT_STATE.AUSENTE);
});

test("prioridades son deterministas y explicables", () => {
  const status = bundleFromRows(rows);
  const first = recommendPriorities(status);
  const second = recommendPriorities(status);
  assert.deepEqual(first, second);
  assert.ok(first[0].rank === 1);
  assert.match(first[0].because, /./);
});

test("borrador de delegación nunca despacha y exige aprobación humana", () => {
  const status = bundleFromRows(rows);
  const draft = prepareDelegationDraft({
    project: "Founder",
    scope: "Revisar autorización",
    status
  });
  assert.equal(draft.dispatch, false);
  assert.equal(draft.requiresHumanApproval, true);
  assert.ok(draft.blockersAddressed.length >= 1);
});

test("analyzeFounderBridge agrupa consulta, bloqueos y prioridades", () => {
  const status = bundleFromRows(rows);
  const analysis = analyzeFounderBridge(status);
  assert.ok(analysis.consult.items.length);
  assert.ok(analysis.blockers.length);
  assert.ok(analysis.priorities.length);
});