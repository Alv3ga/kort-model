import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openExperimentCheckpointManager } from "../lab/data-foundry/checkpoint-manager.mjs";

const QUEUE_PATH = path.resolve("lab/data-foundry/experiment-queue-v1.json");

test("[Experiment Queue V1] valida E01-E10, estados permitidos, cero duplicados y tope de 6 CCU", async () => {
  const queue = JSON.parse(await readFile(QUEUE_PATH, "utf8"));
  assert.equal(queue.schema, "kort-experiment-queue-v1");
  assert.equal(queue.accountSnapshot.autoPurchaseAllowed, false);

  const ids = queue.experiments.map((e) => e.id);
  assert.deepEqual(ids, ["E01", "E02", "E03", "E04", "E05", "E06", "E07", "E08", "E09", "E10"]);

  const allowedStates = new Set(queue.allowedStates);
  const configFingerprints = new Set();
  for (const exp of queue.experiments) {
    assert.ok(allowedStates.has(exp.state), `Estado invalido en ${exp.id}: ${exp.state}`);
    assert.ok(exp.hypothesis && exp.successCriteria.length > 0 && exp.stopCriteria.length > 0);
    assert.ok(exp.maxCcu <= 2.0, `${exp.id} excede 2.0 CCU de referencia`);
    const fp = JSON.stringify({ baseModel: exp.baseModel, datasetSha256: exp.datasetSha256, config: exp.config });
    assert.ok(!configFingerprints.has(fp), `Configuracion duplicada en ${exp.id}`);
    configFingerprints.add(fp);
  }

  const block1 = queue.authorizationBlocks[0];
  assert.equal(block1.blockId, "BLOCK-1-E03-TO-E06");
  assert.equal(block1.maxJointBudgetCcu, 6.0);
  const sumEst = queue.experiments
    .filter((e) => block1.experiments.includes(e.id))
    .reduce((acc, e) => acc + e.estimatedCcu, 0);
  assert.ok(sumEst <= block1.maxJointBudgetCcu, `Estimacion conjunta ${sumEst} excede 6.0 CCU`);
  assert.equal(queue.accountSnapshot.autoPurchaseAllowed, false);

  if (block1.authorized === true) {
    assert.equal(typeof block1.authorizedBy, "string");
    assert.ok(block1.authorizedBy.trim().length >= 3, "authorizedBy historico obligatorio");
    assert.equal(typeof block1.authorizedAt, "string");
    assert.ok(!Number.isNaN(Date.parse(block1.authorizedAt)), "authorizedAt debe ser fecha verificable");
    assert.equal(typeof block1.closedAt, "string");
    assert.ok(!Number.isNaN(Date.parse(block1.closedAt)), "closedAt debe ser fecha verificable");
    assert.ok(Date.parse(block1.closedAt) >= Date.parse(block1.authorizedAt));
    const commits = block1.authorizationEvidence?.commits ?? [];
    assert.ok(commits.some((c) => String(c).startsWith("86a77b35")), "Falta evidencia commit 86a77b35");
    assert.ok(commits.some((c) => String(c).startsWith("3e998466")), "Falta evidencia commit 3e998466");
    assert.equal(block1.reactivationAllowed, false);
    assert.equal(block1.authorizationStatus, "HISTORICAL_CLOSED");
  } else {
    assert.equal(block1.authorized, false);
  }

  const closedIds = ["E01", "E02", "E03", "E04", "E05", "E06", "E07"];
  for (const id of closedIds) {
    const exp = queue.experiments.find((e) => e.id === id);
    assert.equal(exp.state, "COMPLETED", `${id} debe permanecer cerrado`);
  }
  assert.equal(queue.experiments.find((e) => e.id === "E03").maxCcu, 0.0);

  const e06 = queue.experiments.find((e) => e.id === "E06");
  const e07 = queue.experiments.find((e) => e.id === "E07");
  assert.match(String(e06.decision), /NOT_PROMOTED/);
  assert.match(String(e07.decision), /NOT_PROMOTED/);
  assert.equal(e06.reactivationAllowed, false);
  assert.equal(e07.reactivationAllowed, false);
  assert.equal(e06.closed, true);
  assert.equal(e07.closed, true);
  for (const exp of [e06, e07]) {
    assert.ok(!["READY", "RUNNING", "QUEUED", "EVALUATING", "CHECKPOINTED"].includes(exp.state));
  }
});

test("[Experiment Queue V1] integra checkpoint-manager real para reanudacion SHA-256 sin repetir pasos", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-queue-ckpt-"));
  try {
    const mgr = await openExperimentCheckpointManager({
      rootDir: dir,
      runId: "E04-smoke-cpu",
      experimentFingerprint: "e04-dry-run",
      workstream: "kort_training"
    });
    await mgr.saveCheckpoint({
      stage: "training",
      step: 15,
      totalSteps: 45,
      epoch: 1,
      completedItemIds: ["batch-1", "batch-2"],
      metrics: { schemaValidityPct: 62.5 },
      ccuSpentSoFar: 0.25
    });
    const loaded = await mgr.recoverLatestValidCheckpoint();
    assert.equal(loaded.found, true, "Debe recuperar checkpoint valido");
    assert.equal(loaded.checkpoint.step, 15);
    assert.equal(loaded.checkpoint.ccuSpentSoFar, 0.25);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
