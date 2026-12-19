/**
 * ESCENARIO SINTÉTICO DE RELOJ CONTROLADO
 *
 * Esta batería NO usa el reloj de pared ni datos reales.
 * Simula varios días con un reloj inyectable, reinicios intermedios,
 * horario nocturno de silencio, saturación de presupuesto de atención,
 * compromisos con plazo y deduplicación.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInjectableClock } from "../src/proactive/clock.mjs";
import { evaluateIntervention } from "../src/proactive/intervention.mjs";
import { isInQuietHours } from "../src/proactive/quiet-hours.mjs";
import { createProactiveCompanion } from "../src/proactive/engine.mjs";
import { createDedupRegistry } from "../src/personal-assistant/proactivity/dedup.mjs";

const SCENARIO = "ESCENARIO SINTÉTICO DE RELOJ CONTROLADO";
const DAY_MS = 24 * 60 * 60 * 1000;

function utc(iso) {
  return Date.parse(iso);
}

async function openCompanion(clock, extras = {}) {
  return createProactiveCompanion({
    clock,
    timeZone: "UTC",
    interventionMode: extras.interventionMode ?? "suggest",
    quietHours: { start: "22:00", end: "07:00", timeZone: "UTC", allowUrgent: false, ...(extras.quietHours ?? {}) },
    attentionBudget: { dailyCap: extras.dailyCap ?? 8 },
    dedup: { cooldownMs: extras.cooldownMs ?? 6 * 60 * 60 * 1000 },
    storePath: extras.storePath,
    reviewEveryMs: extras.reviewEveryMs ?? DAY_MS,
    projectStaleMs: extras.projectStaleMs ?? 2 * DAY_MS,
    deadlineSoonMs: extras.deadlineSoonMs ?? DAY_MS
  });
}

test(`${SCENARIO}: quiet hours nocturnas y reloj inyectable`, () => {
  assert.equal(isInQuietHours(utc("2026-12-14T23:15:00.000Z"), { start: "22:00", end: "07:00", timeZone: "UTC" }), true);
  assert.equal(isInQuietHours(utc("2026-12-15T06:59:00.000Z"), { start: "22:00", end: "07:00", timeZone: "UTC" }), true);
  assert.equal(isInQuietHours(utc("2026-12-15T07:00:00.000Z"), { start: "22:00", end: "07:00", timeZone: "UTC" }), false);
  assert.equal(isInQuietHours(utc("2026-12-15T12:00:00.000Z"), { start: "22:00", end: "07:00", timeZone: "UTC" }), false);
});

test(`${SCENARIO}: modos observe / suggest / act y bloqueo de envíos externos`, async () => {
  const observe = evaluateIntervention({ mode: "observe", action: "personal.local.notify" });
  assert.equal(observe.execute, false);
  assert.equal(observe.suggest, false);
  assert.equal(observe.observe, true);

  const suggest = evaluateIntervention({ mode: "suggest", action: "personal.remind.local" });
  assert.equal(suggest.execute, false);
  assert.equal(suggest.suggest, true);

  const actLocal = evaluateIntervention({ mode: "act", action: "personal.remind.local" });
  assert.equal(actLocal.execute, true);

  const actSend = evaluateIntervention({ mode: "act", action: "gmail.send", confirmed: true });
  assert.equal(actSend.execute, false);
  assert.equal(actSend.requiresConfirmation, true);

  const clock = createInjectableClock(utc("2026-12-14T09:00:00.000Z"));
  const companion = await openCompanion(clock, { interventionMode: "act" });
  const blocked = await companion.requestAction({ action: "gmail.send", payload: { threadId: "synth-1" }, confirmed: true });
  assert.equal(blocked.executed, false);
  const local = await companion.requestAction({ action: "personal.local.notify", payload: { id: "n1" } });
  assert.equal(local.executed, true);
});

test(`${SCENARIO}: deduplicación persistente reutiliza el registro existente`, () => {
  const dedup = createDedupRegistry({ cooldownMs: 60_000 });
  const alert = { kind: "reminder", sourceId: "r1", summary: "Llamar" };
  assert.equal(dedup.shouldEmit(alert, 0), true);
  const snap = dedup.exportState();
  const restored = createDedupRegistry({ cooldownMs: 60_000 });
  restored.loadState(snap);
  assert.equal(restored.shouldEmit(alert, 1_000), false);
  assert.equal(restored.shouldEmit(alert, 61_000), true);
});

test(`${SCENARIO}: cinco días, reinicios, silencio nocturno, plazos, presupuesto y deduplicación`, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-proactive-synth-"));
  const storePath = path.join(dir, "proactive-state.json");
  const clock = createInjectableClock(utc("2026-12-14T08:00:00.000Z"));

  let companion = await openCompanion(clock, { storePath, dailyCap: 3, cooldownMs: 12 * 60 * 60 * 1000 });
  await companion.addReminder({
    id: "rem-standup",
    title: "Preparar standup sintético",
    dueAt: "2026-12-14T10:00:00.000Z",
    priority: "high"
  });
  await companion.addCommitment({
    id: "cmt-informe",
    title: "Entregar informe sintético",
    dueAt: "2026-12-16T20:00:00.000Z",
    priority: "high"
  });
  await companion.addTask({ id: "tsk-abierta", title: "Revisar notas sintéticas", priority: "normal" });
  await companion.addProject({
    id: "prj-kortia",
    title: "Proyecto sintético Kortia",
    updatedAt: "2026-12-14T08:00:00.000Z",
    priority: "normal"
  });
  await companion.setAgendaEvents([
    {
      id: "evt-a",
      summary: "Bloque sintético A",
      start: "2026-12-14T09:00:00.000Z",
      end: "2026-12-14T10:00:00.000Z"
    },
    {
      id: "evt-b",
      summary: "Bloque sintético B",
      start: "2026-12-14T09:30:00.000Z",
      end: "2026-12-14T10:30:00.000Z"
    }
  ]);

  const day1Morning = await companion.tick();
  assert.equal(day1Morning.day, "2026-12-14");
  assert.equal(day1Morning.quietHours, false);
  assert.ok(day1Morning.agenda.conflicts.length >= 1);
  assert.ok(day1Morning.suggestions.some((s) => s.kind === "daily_agenda"));
  assert.ok(day1Morning.suggestions.some((s) => s.kind === "task_review"));

  clock.set(utc("2026-12-14T10:00:00.000Z"));
  const reminderTick = await companion.tick();
  assert.ok(reminderTick.suggestions.some((s) => s.kind === "reminder" && s.sourceId === "rem-standup"));

  clock.set(utc("2026-12-14T10:05:00.000Z"));
  const dedupTick = await companion.tick();
  assert.equal(dedupTick.suggestions.filter((s) => s.sourceId === "rem-standup").length, 0);

  await companion.addNews({
    id: "news-noche",
    title: "Novedad sintética nocturna",
    priority: "normal",
    important: true
  });
  clock.set(utc("2026-12-14T23:10:00.000Z"));
  const nightTick = await companion.tick();
  assert.equal(nightTick.quietHours, true);
  assert.equal(nightTick.suggestions.length, 0);
  assert.ok(nightTick.deferred.some((d) => d.sourceId === "news-noche"));

  companion = await openCompanion(clock, { storePath, dailyCap: 3, cooldownMs: 12 * 60 * 60 * 1000 });
  clock.set(utc("2026-12-14T23:40:00.000Z"));
  const nightRestart = await companion.tick();
  assert.equal(nightRestart.quietHours, true);
  assert.equal(nightRestart.suggestions.filter((s) => s.sourceId === "news-noche").length, 0);
  assert.equal(
    nightRestart.suggestions.filter((s) => s.sourceId === "rem-standup").length,
    0,
    "un reinicio nocturno no debe repetir el recordatorio ya sugerido"
  );

  clock.set(utc("2026-12-15T08:00:00.000Z"));
  const day2 = await companion.tick();
  assert.equal(day2.day, "2026-12-15");
  assert.ok(day2.suggestions.some((s) => s.sourceId === "news-noche"));
  const newsOnce = companion.exportRuntime().emittedKeys.filter((k) => k.includes("news-noche"));
  assert.equal(newsOnce.length, 1);

  companion = await openCompanion(clock, { storePath, dailyCap: 3, cooldownMs: 12 * 60 * 60 * 1000 });
  clock.set(utc("2026-12-15T08:30:00.000Z"));
  const day2Restart = await companion.tick();
  assert.equal(day2Restart.suggestions.filter((s) => s.sourceId === "news-noche").length, 0);

  clock.set(utc("2026-12-16T09:00:00.000Z"));
  await companion.addNews({ id: "news-a", title: "Novedad A", priority: "low", important: true });
  await companion.addNews({ id: "news-b", title: "Novedad B", priority: "low", important: true });
  await companion.addNews({ id: "news-c", title: "Novedad C", priority: "low", important: true });
  await companion.addNews({ id: "news-d", title: "Novedad D", priority: "low", important: true });
  const day3 = await companion.tick();
  assert.equal(day3.day, "2026-12-16");
  assert.ok(day3.suggestions.some((s) => s.kind === "commitment_due_soon" && s.sourceId === "cmt-informe"));
  assert.ok(day3.batched.length >= 1, "el presupuesto diario debe saturar y agrupar el exceso");
  assert.ok(day3.attention.emittedToday <= 3);

  clock.set(utc("2026-12-16T18:00:00.000Z"));
  await companion.tick();

  companion = await openCompanion(clock, { storePath, dailyCap: 3, cooldownMs: 12 * 60 * 60 * 1000 });
  clock.set(utc("2026-12-17T09:00:00.000Z"));
  const day4 = await companion.tick();
  assert.equal(day4.day, "2026-12-17");
  assert.equal(day4.downtimeCatchUp, true);
  assert.ok(
    day4.recoveredOverdue.some((item) => item.sourceId === "cmt-informe")
      || day4.suggestions.some((s) => s.kind === "commitment_overdue" && s.sourceId === "cmt-informe")
      || companion.exportRuntime().emittedKeys.some((k) => k.includes("cmt-informe") && k.includes("overdue")),
    "el plazo vencido durante el apagado debe recuperarse"
  );
  assert.ok(day4.suggestions.some((s) => s.kind === "project_followup") || day4.observations.some((o) => o.kind === "project_followup"));

  const overdueKeysAfterRecovery = companion.exportRuntime().emittedKeys.filter((k) => k.includes("cmt-informe") && k.includes("overdue"));
  companion = await openCompanion(clock, { storePath, dailyCap: 8, cooldownMs: 12 * 60 * 60 * 1000 });
  clock.set(utc("2026-12-17T11:00:00.000Z"));
  const day4Again = await companion.tick();
  const overdueKeysLater = companion.exportRuntime().emittedKeys.filter((k) => k.includes("cmt-informe") && k.includes("overdue"));
  assert.equal(overdueKeysLater.length, overdueKeysAfterRecovery.length);
  assert.equal(day4Again.suggestions.filter((s) => s.kind === "commitment_overdue").length, 0);

  await companion.setInterventionMode("observe");
  await companion.addNews({ id: "news-observe", title: "Solo observar", priority: "normal", important: true });
  clock.set(utc("2026-12-18T09:00:00.000Z"));
  const day5 = await companion.tick();
  assert.equal(day5.day, "2026-12-18");
  assert.equal(day5.interventionMode, "observe");
  assert.equal(day5.suggestions.length, 0);
  assert.equal(day5.actions.length, 0);
  assert.ok(day5.observations.some((o) => o.sourceId === "news-observe"));

  await companion.setInterventionMode("act");
  await companion.addReminder({
    id: "rem-act",
    title: "Recordatorio reversible",
    dueAt: "2026-12-18T10:00:00.000Z",
    priority: "normal"
  });
  clock.set(utc("2026-12-18T10:00:00.000Z"));
  const actTick = await companion.tick();
  assert.ok(actTick.actions.some((a) => a.sourceId === "rem-act" && a.action === "personal.remind.local"));
  const blocked = await companion.requestAction({ action: "calendar.insert", confirmed: false });
  assert.equal(blocked.executed, false);

  clock.set(utc("2026-12-19T08:00:00.000Z"));
  const day6 = await companion.tick();
  assert.equal(day6.day, "2026-12-19");
  const digest = companion.buildNewsDigest();
  assert.ok(digest.items.length >= 1);
  const agenda = companion.buildDailyAgenda();
  assert.equal(agenda.date, "2026-12-19");
});

test(`${SCENARIO}: observe no consume presupuesto ni ejecuta`, async () => {
  const clock = createInjectableClock(utc("2026-12-14T11:00:00.000Z"));
  const companion = await openCompanion(clock, { interventionMode: "observe", dailyCap: 1 });
  await companion.addReminder({
    id: "rem-obs",
    title: "Recordatorio observado",
    dueAt: "2026-12-14T10:30:00.000Z",
    priority: "high"
  });
  const tick = await companion.tick();
  assert.equal(tick.suggestions.length, 0);
  assert.equal(tick.actions.length, 0);
  assert.ok(tick.observations.some((o) => o.sourceId === "rem-obs"));
  assert.equal(companion.attention.exportState().emittedToday, 0);
});
