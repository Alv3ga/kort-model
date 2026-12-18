import test from "node:test";
import assert from "node:assert/strict";
import { createPersonalAssistant } from "../../src/personal-assistant/index.mjs";
import { createDedupRegistry } from "../../src/personal-assistant/proactivity/dedup.mjs";
import { createPreferenceStore } from "../../src/personal-assistant/proactivity/preference-store.mjs";
import { createProactivityEngine } from "../../src/personal-assistant/proactivity/engine.mjs";

test("motor proactivo deduplica avisos con cooldown", () => {
  const dedup = createDedupRegistry({ cooldownMs: 60_000 });
  const alert = { kind: "email", sourceId: "t1", summary: "Hola" };
  assert.equal(dedup.shouldEmit(alert, 0), true);
  assert.equal(dedup.shouldEmit(alert, 1000), false);
  assert.equal(dedup.shouldEmit(alert, 61_000), true);
});

test("aprendizaje por corrección ajusta prioridad", () => {
  const prefs = createPreferenceStore();
  prefs.applyCorrection({ type: "priority", label: "seguimiento", delta: 5 });
  assert.equal(prefs.scorePriority("normal", ["seguimiento"]), "high");
  prefs.applyCorrection({ type: "suppress", category: "spam-fixture" });
  assert.equal(prefs.isSuppressed("spam-fixture"), true);
});

test("modos focus/rest/available filtran alertas", async () => {
  const pa = await createPersonalAssistant();
  const base = await pa.refresh();
  pa.engine.setMode("rest");
  const rest = await pa.refresh();
  assert.ok(rest.alerts.length <= base.alerts.length);
  pa.engine.setMode("focus");
  const focus = await pa.refresh();
  assert.ok(focus.alerts.every(a => ["high", "urgent"].includes(a.priority) || a.kind === "calendar_conflict"));
});

test("resumen diario incluye pendientes recuperados", async () => {
  const pa = await createPersonalAssistant();
  const { summary } = await pa.refresh();
  assert.ok(summary.counts.professionalEmails >= 1);
  assert.ok(Array.isArray(summary.recoveredPending));
  assert.ok(summary.highlights.length >= 1);
});

test("integración refresh genera notificaciones de escritorio", async () => {
  const pa = await createPersonalAssistant();
  const { notifications } = await pa.refresh();
  assert.ok(notifications.length >= 1);
  assert.equal(notifications[0].type, "kort.personal.alert");
});