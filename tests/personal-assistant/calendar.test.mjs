import test from "node:test";
import assert from "node:assert/strict";
import { createCalendarAdapter, detectConflicts, findAvailability } from "../../src/personal-assistant/adapters/calendar/calendar-adapter.mjs";
import { createGmailAdapter } from "../../src/personal-assistant/adapters/gmail/gmail-adapter.mjs";
import { correlateWithEmail } from "../../src/personal-assistant/adapters/calendar/calendar-adapter.mjs";
import { assertExternalMutationAllowed } from "../../src/personal-assistant/security/action-receipt.mjs";

test("detecta conflictos deterministas en agenda sintética", async () => {
  const cal = await createCalendarAdapter();
  const conflicts = cal.getConflicts();
  assert.ok(conflicts.length >= 1);
  const pair = conflicts.find(c => c.eventA === "evt-002" && c.eventB === "evt-004");
  assert.ok(pair);
  assert.ok(pair.overlapMinutes > 0);
});

test("calcula ventanas de disponibilidad", async () => {
  const cal = await createCalendarAdapter();
  const slots = cal.getAvailability("2026-12-18T08:00:00+01:00", "2026-12-18T18:00:00+01:00", 30);
  assert.ok(slots.length >= 1);
  const events = (await cal.readSnapshot()).items;
  const extra = findAvailability(events, "2026-12-18T08:00:00+01:00", "2026-12-18T08:30:00+01:00", 15);
  assert.ok(extra.length >= 1);
  assert.equal(detectConflicts(events).length, cal.getConflicts().length);
});

test("correlaciona eventos con hilos de correo y proyecto", async () => {
  const cal = await createCalendarAdapter();
  const gmail = await createGmailAdapter();
  const linked = correlateWithEmail(cal.events, gmail.threads);
  const evt = linked.find(e => e.id === "evt-002");
  assert.equal(evt.emailThreadId, "thr-prof-002");
  assert.equal(evt.linkedThread?.projectTag, "kortia");
});

test("propuesta de evento no muta calendario real", async () => {
  const cal = await createCalendarAdapter();
  const { receipt } = cal.proposeEvent({ summary: "Demo", start: "2026-12-19T10:00:00+01:00", end: "2026-12-19T11:00:00+01:00" });
  assert.equal(receipt.status, "proposed");
  assert.throws(() => assertExternalMutationAllowed(receipt));
});