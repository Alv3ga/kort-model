import test from "node:test";
import assert from "node:assert/strict";
import { createProactiveNotificationQueue } from "../../src/desktop-companion/notifications.mjs";
import { createPersonalAssistant } from "../../src/personal-assistant/index.mjs";
import {
  createPersonalAlertEnqueuePolicy,
  createUnifiedAcerBridge,
  enqueuePersonalNotifications
} from "../../src/unified-acer-bridge.mjs";
import { resolvePersonalIntent } from "../../src/personal-assistant/desktop-bridge/nl-resolver.mjs";
import {
  computeSnoozeUntilMs,
  DEFAULT_SNOOZE_MS,
  isSnoozeActive,
  parseSnoozeDurationMs
} from "../../src/personal-assistant/desktop-bridge/snooze-policy.mjs";
import { createDesktopCompanion } from "../../src/desktop-companion/index.mjs";
import { createCompanionController } from "../../apps/desktop-windows/lib/companion-controller.mjs";

function monitorFixture() {
  return [{ index: 0, x: 0, y: 0, width: 1920, height: 1080, workArea: { x: 0, y: 0, width: 1920, height: 1000 } }];
}

test("cola proactiva: reintentos suprimidos convergen y no crecen sin límite", () => {
  const q = createProactiveNotificationQueue({ minIntervalMs: 10_000, maxSuppressAttempts: 3 });
  q.enqueue({ id: "loop", priority: "normal", title: "T", body: "" });
  assert.equal(q.size(), 1);
  const t0 = 1_000;
  for (let i = 0; i < 100; i++) {
    q.popForDisplay(t0 + i * 100);
  }
  assert.equal(q.size(), 0);
});

test("cola proactiva: deduplica id en enqueue", () => {
  const q = createProactiveNotificationQueue({ minIntervalMs: 0 });
  q.enqueue({ id: "same", priority: "alta", title: "1", body: "" });
  q.enqueue({ id: "same", priority: "alta", title: "2", body: "" });
  assert.equal(q.size(), 1);
});

test("puente unificado: refresh repetido no reencola indefinidamente", async () => {
  const bridge = await createUnifiedAcerBridge({
    personalEnqueue: { cooldownMs: 60_000, maxRequeueAttempts: 2 }
  });
  const companion = createDesktopCompanion({ monitors: monitorFixture() });
  const t0 = 5_000_000;
  let lastSize = 0;
  for (let i = 0; i < 20; i++) {
    const r = await bridge.refreshAndEnqueue(companion, t0 + i);
    assert.ok(r.enqueued + r.skipped >= 0);
    lastSize = companion.notifications.size();
    assert.ok(lastSize <= 8);
  }
  assert.ok(lastSize <= 8);
  const policy = bridge.enqueuePolicy;
  const sampleId = "personal-demo-thread-1";
  assert.ok(policy.getAttempts(sampleId) <= 2 || lastSize === 0);
});

test("política snooze determinista suprime y rehabilita alertas", async () => {
  assert.equal(parseSnoozeDurationMs("2 horas"), 2 * 60 * 60 * 1000);
  assert.equal(parseSnoozeDurationMs(""), DEFAULT_SNOOZE_MS);
  const now = 10_000;
  const until = computeSnoozeUntilMs(now, 60_000);
  assert.equal(isSnoozeActive(until, now + 30_000), true);
  assert.equal(isSnoozeActive(until, now + 61_000), false);

  let clock = now;
  const pa = await createPersonalAssistant({
    proactivity: { dedup: { cooldownMs: 1000 }, now: () => clock }
  });
  pa.engine.setSnoozeUntil(until);
  const during = await pa.refresh();
  assert.equal(during.alerts.length, 0);
  clock = until + 2_000;
  pa.engine.clearSnooze();
  const after = await pa.refresh();
  assert.ok(after.alerts.length >= 1);
});

test("modo solo con prefijo «modo …»; snooze vía controlador", async () => {
  assert.equal(resolvePersonalIntent("quiero un descanso largo").intent, "unknown");
  assert.equal(resolvePersonalIntent("estoy disponible hoy").intent, "unknown");
  assert.equal(resolvePersonalIntent("modo descanso").intent, "set_mode");
  assert.equal(resolvePersonalIntent("modo descanso").mode, "rest");

  let clock = 20_000_000;
  const bridge = await createUnifiedAcerBridge({
    now: () => clock,
    personalOptions: { proactivity: { dedup: { cooldownMs: 1000 }, now: () => clock } }
  });
  const ctrl = createCompanionController({
    companionOptions: { monitors: monitorFixture(), notifications: { minIntervalMs: 0 } },
    unifiedBridge: bridge,
    now: () => clock
  });
  const t0 = clock;
  await bridge.refreshAndEnqueue(ctrl.companion, t0);
  const before = ctrl.companion.notifications.size();
  const turn = await ctrl.sendQuickReply("pospon 30 min");
  assert.equal(turn.personal, true);
  assert.ok(turn.effect?.snoozeUntil > t0);
  clock = t0 + 1000;
  const queued = await bridge.refreshAndEnqueue(ctrl.companion, clock);
  assert.equal(queued.snap.alerts.length, 0);
  assert.equal(ctrl.companion.notifications.size(), before);
  clock = turn.effect.snoozeUntil + 5_000;
  const postSnooze = await bridge.refreshAndEnqueue(ctrl.companion, clock);
  assert.ok(postSnooze.snap.alerts.length >= 1);
});