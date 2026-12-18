import test from "node:test";
import assert from "node:assert/strict";
import { createPersonalAssistant } from "../../src/personal-assistant/index.mjs";
import { filterNotificationsForMode, formatDesktopNotification } from "../../src/personal-assistant/desktop-bridge/notifications.mjs";
import { resolvePersonalIntent } from "../../src/personal-assistant/desktop-bridge/nl-resolver.mjs";

test("formato de notificación respeta modo focus", () => {
  const alert = { kind: "email", priority: "high", summary: "Demo", progressive: true };
  const n = formatDesktopNotification(alert, "focus");
  assert.equal(n.mode, "focus");
  assert.equal(n.routing.batch, true);
});

test("filtro de notificaciones en modo rest solo deja urgentes", () => {
  const items = [
    formatDesktopNotification({ kind: "a", priority: "normal", summary: "n" }, "available"),
    formatDesktopNotification({ kind: "b", priority: "urgent", summary: "u" }, "available")
  ];
  const rest = filterNotificationsForMode(items, "rest");
  assert.equal(rest.length, 1);
  assert.equal(rest[0].alert.priority, "urgent");
});

test("resolución NL para borrador, snooze, tarea y modos", async () => {
  const pa = await createPersonalAssistant();
  assert.equal(resolvePersonalIntent("acepta el borrador").intent, "accept_draft");
  assert.equal(resolvePersonalIntent("pospon 2 horas").intent, "snooze");
  assert.equal(resolvePersonalIntent("convierte en tarea").intent, "create_task");
  assert.equal(resolvePersonalIntent("bloquea el calendario").intent, "reserve_calendar_block");
  assert.equal(resolvePersonalIntent("necesito descanso").intent, "unknown");
  assert.equal(resolvePersonalIntent("focus ahora").intent, "unknown");
  const mode = pa.resolveNaturalLanguage("modo concentración");
  assert.equal(mode.resolved.mode, "focus");
  assert.equal(mode.effect.ok, true);
});