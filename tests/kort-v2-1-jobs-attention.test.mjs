import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAttentionBudget } from "../src/personal-assistant/proactivity/attention-budget.mjs";
import { createProactivityEngine } from "../src/personal-assistant/proactivity/engine.mjs";
import { createKortJobsEngine } from "../src/jobs/kort-jobs.mjs";

test("presupuesto de atención respeta tope diario y genera digest", () => {
  let now = 0;
  const budget = createAttentionBudget({ dailyCap: 2, now: () => now, dayKey: () => "2026-12-18" });
  const alert = { kind: "email", sourceId: "a1", context: "professional" };
  assert.equal(budget.shouldEmitSpontaneous(alert).allow, true);
  assert.equal(budget.shouldEmitSpontaneous({ ...alert, sourceId: "a2" }).allow, true);
  const batched = budget.shouldEmitSpontaneous({ ...alert, sourceId: "a3" });
  assert.equal(batched.allow, false);
  assert.equal(batched.reason, "batch_digest");
  const digest = budget.flushBatchDigest();
  assert.equal(digest.alerts.length, 1);
});

test("aprendizaje por descartes suprime avisos futuros y permite purga", () => {
  const budget = createAttentionBudget({ dailyCap: 50, now: () => 1000 });
  const alert = { kind: "email", sourceId: "x", context: "personal" };
  budget.recordDismissed(alert);
  budget.recordDismissed(alert);
  const gate = budget.shouldEmitSpontaneous(alert);
  assert.equal(gate.allow, false);
  assert.equal(gate.reason, "learned_suppress");
  budget.purgeRules({ keyPrefix: "email:" });
  const gate2 = budget.shouldEmitSpontaneous(alert);
  assert.equal(gate2.allow, true);
});

test("motor proactivo integra presupuesto de atención", () => {
  const engine = createProactivityEngine({
    attentionBudget: { dailyCap: 0, now: () => 1, dayKey: () => "2026-12-18" },
    dedup: { cooldownMs: 0 }
  });
  const alerts = engine.ingestSignals({
    classifiedEmails: [
      {
        threadId: "t1",
        subject: "Demo",
        context: "professional",
        priority: "urgent",
        category: "legal",
        important: true,
        pendingReply: false
      }
    ],
    calendarConflicts: [],
    pendingThreads: []
  });
  assert.equal(alerts.length, 0);
  const digest = engine.flushAttentionDigest();
  assert.ok(digest.alerts.length >= 1);
});

test("kort_jobs persiste checkpoints y reanuda sin duplicar pasos", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-jobs-"));
  const dbPath = path.join(dir, "jobs.sqlite");
  const engine = await createKortJobsEngine({ dbPath, preferSqlite: true });
  const job = await engine.createJob("demo-sync", { target: "local" });
  await engine.runStep(job.id, { id: "step-read", action: "gmail.read" });
  await engine.runStep(job.id, { id: "step-read", action: "gmail.read" });
  const mid = await engine.getJob(job.id);
  assert.deepEqual(mid.checkpoint.completedSteps, ["step-read"]);
  engine.close();
  const engine2 = await createKortJobsEngine({ dbPath, preferSqlite: true });
  const reloaded = await engine2.getJob(job.id);
  assert.equal(reloaded.state, "running");
  assert.deepEqual(reloaded.checkpoint.completedSteps, ["step-read"]);
  await engine2.runStep(job.id, { id: "step-read", action: "gmail.read" });
  const again = await engine2.getJob(job.id);
  assert.equal(again.checkpoint.completedSteps.length, 1);
  engine2.close();
});

test("acciones fuera de READ_ONLY_ALLOWLIST detienen en waiting_human", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-jobs-human-"));
  const engine = await createKortJobsEngine({ dataDir: dir });
  const job = await engine.createJob("needs-human");
  const stopped = await engine.runStep(job.id, { id: "send", action: "gmail.send", payload: {} });
  assert.equal(stopped.state, "waiting_human");
  assert.equal(stopped.checkpoint.pendingAction, "gmail.send");
  await assert.rejects(engine.runStep(job.id, { id: "next", action: "gmail.read" }), /waiting_human/i);
  await assert.rejects(engine.complete(job.id), /waiting_human/i);
  engine.close();
});

test("resume desde waiting_human exige humanAuthAt (fail-closed)", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-jobs-human-resume-"));
  const engine = await createKortJobsEngine({ dataDir: dir });
  const job = await engine.createJob("needs-human-resume");
  await engine.runStep(job.id, { id: "send", action: "gmail.send", payload: {} });
  await assert.rejects(engine.resume(job.id), /humanAuthAt/i);
  const resumed = await engine.resume(job.id, { humanAuthAt: "2026-12-18T12:00:00.000Z" });
  assert.equal(resumed.state, "running");
  engine.close();
});