import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CHECKPOINT_SCHEMA_VERSION,
  openExperimentCheckpointManager,
  runResumableBatch
} from "../lab/data-foundry/checkpoint-manager.mjs";
import {
  DEFAULT_MONTHLY_ALLOCATION,
  DOCUMENTED_GOOGLE_AI_PRO_MONTHLY_CCU,
  PRIORITY_TIERS,
  WORKSTREAMS,
  computeBudgetCaps,
  computeExperimentFingerprint,
  openComputeBudgetLedger
} from "../lab/data-foundry/compute-budget.mjs";

const NOTEBOOK_PATH = path.resolve("lab/data-foundry/notebooks/kort-data-foundry-v1-pilot.ipynb");
const PYTHON_RUNTIME_PATH = path.resolve("lab/data-foundry/colab_checkpoint_runtime.py");

test("[Compute Budget] presupuesto base suma 200 CCU (100%) y escala fielmente al saldo verificado", () => {
  const pctSum = Object.values(DEFAULT_MONTHLY_ALLOCATION).reduce((acc, w) => acc + w.sharePct, 0);
  assert.equal(pctSum, 100);

  const base = computeBudgetCaps(DOCUMENTED_GOOGLE_AI_PRO_MONTHLY_CCU);
  assert.equal(base.totalAvailableCcu, 200);
  assert.equal(base.operationalCapCcu, 180);
  assert.equal(base.contingencyReserveCcu, 20);
  assert.equal(base.byWorkstream[WORKSTREAMS.KORT_TRAINING].allocatedCcu, 90);
  assert.equal(base.byWorkstream[WORKSTREAMS.LOCAL_MODEL_OPTIMIZATION].allocatedCcu, 40);
  assert.equal(base.byWorkstream[WORKSTREAMS.SYNTHETIC_DATA_GENERATION].allocatedCcu, 30);
  assert.equal(base.byWorkstream[WORKSTREAMS.KORTIA_ENGINES_EVAL].allocatedCcu, 10);
  assert.equal(base.byWorkstream[WORKSTREAMS.FOUNDER_EVAL].allocatedCcu, 10);

  // Reconciliacion ante saldo real menor (ej. 120 CCU restantes en el ciclo)
  const scaled = computeBudgetCaps(120);
  assert.equal(scaled.totalAvailableCcu, 120);
  assert.equal(scaled.operationalCapCcu, 108);
  assert.equal(scaled.contingencyReserveCcu, 12);
  assert.equal(scaled.byWorkstream[WORKSTREAMS.KORT_TRAINING].allocatedCcu, 54);
});

test("[Compute Budget] estado inicial sin verificar, CPU-first, anti-redundancia, bloqueo A100 y cero compras", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "kort-budget-"));
  try {
    const ledger = await openComputeBudgetLedger({ dir: tempDir });
    assert.equal(ledger.autoPurchaseAllowed, false);

    const initial = ledger.summarizeUsage();
    assert.equal(initial.verificationStatus, "PENDING_USER_LOGIN_VERIFICATION");
    assert.equal(initial.isAccountVerified, false);

    // 1. CPU-first: bloquea GPU Colab para tareas deterministas Kortia / Founder / dataset
    const cpuRedirect = ledger.evaluateExperimentRequest({
      workstream: WORKSTREAMS.KORTIA_ENGINES_EVAL,
      taskType: "kortia_formula_test",
      accelerator: "COLAB_T4",
      estimatedHours: 1,
      hypothesis: "Test formulas IRPF",
      expectedGainMetric: "100% accuracy",
      baselineRef: "foundry-v1"
    });
    assert.equal(cpuRedirect.allowed, false);
    assert.equal(cpuRedirect.decision, "REDIRECT_TO_CPU_OR_LOCAL");
    assert.equal(cpuRedirect.recommendedAccelerator, "LOCAL_CPU");

    // 2. Bloquea A100 sin aprobacion explicita
    const blockedA100 = ledger.evaluateExperimentRequest({
      workstream: WORKSTREAMS.KORT_TRAINING,
      taskType: "qlora_sft",
      accelerator: "COLAB_A100_40GB",
      estimatedHours: 1,
      hypothesis: "Probar QLoRA 2B",
      expectedGainMetric: "+5% heldout-40",
      baselineRef: "qwen3.5-2b-base",
      checkpointingEnabled: true,
      checkpointIntervalMinutes: 10
    });
    assert.equal(blockedA100.allowed, false);
    assert.equal(blockedA100.decision, "BLOCKED_HIGH_TIER_APPROVAL_REQUIRED");

    // 3. Bloquea GPU > 0.5 CCU sin checkpointing
    const noCkpt = ledger.evaluateExperimentRequest({
      workstream: WORKSTREAMS.KORT_TRAINING,
      taskType: "qlora_sft",
      accelerator: "COLAB_T4",
      estimatedHours: 2,
      hypothesis: "QLoRA 0.8B v1",
      expectedGainMetric: "tono conciso + tool-calling",
      baselineRef: "qwen3.5-0.8b-base",
      checkpointingEnabled: false
    });
    assert.equal(noCkpt.allowed, false);
    assert.equal(noCkpt.decision, "BLOCKED_CHECKPOINT_REQUIRED");

    // 4. Verificacion real de cuenta (ej. 150 CCU disponibles, renovacion y tasa T4 real)
    const verified = await ledger.recordAccountVerification({
      availableCcu: 150,
      renewalDate: "2027-01-20",
      verifiedRates: { COLAB_T4: 1.4, COLAB_L4: 2.3 },
      source: "colab_ui_verified_test"
    });
    assert.equal(verified.isAccountVerified, true);
    assert.equal(verified.budgetBasisCcu, 150);
    assert.equal(verified.renewalDate, "2027-01-20");

    // 5. Aprueba experimento de alto valor con checkpointing y bloquea repeticion redundante
    const validReq = {
      workstream: WORKSTREAMS.KORT_TRAINING,
      taskType: "qlora_sft",
      baseModel: "Qwen/Qwen3.5-0.8B",
      datasetSha256: "df736e07f33ed1cf5422cd16e45554dad10261c0d3096e7e9568652460b59ecd",
      hyperparams: { lora_r: 8, epochs: 3, seed: 42 },
      evalTarget: "bank-v2-heldout-40",
      accelerator: "COLAB_T4",
      estimatedHours: 2,
      priority: PRIORITY_TIERS.P1_HIGH_VALUE,
      hypothesis: "QLoRA 0.8B mejora formato JSON y abstencion",
      expectedGainMetric: ">= +10% en Nivel A sin regresion en heldout-40",
      baselineRef: "qwen3.5-0.8b-base",
      checkpointingEnabled: true,
      checkpointIntervalMinutes: 10
    };
    const first = await ledger.registerExperiment(validReq);
    assert.equal(first.allowed, true);
    assert.equal(first.rateCcuPerHour, 1.4);
    assert.equal(first.rateSource, "verified_account");
    assert.equal(first.estimatedCcu, 2.8);
    assert.equal(first.accountWarning, null);

    const redundant = ledger.evaluateExperimentRequest(validReq);
    assert.equal(redundant.allowed, false);
    assert.equal(redundant.decision, "BLOCKED_REDUNDANT_EXPERIMENT");
    assert.equal(redundant.existingExperimentId, first.experiment.id);

    // 6. Bloquea sobrecoste y prohibe compras automaticas
    const overBudget = ledger.evaluateExperimentRequest({
      ...validReq,
      hyperparams: { lora_r: 16, epochs: 20, seed: 99 },
      estimatedHours: 200
    });
    assert.equal(overBudget.allowed, false);
    assert.equal(overBudget.decision, "BLOCKED_BUDGET_EXCEEDED");
    assert.equal(overBudget.autoPurchaseAllowed, false);
    assert.equal(overBudget.requiresHumanTopupApproval, true);

    // 7. Fingerprint determinista independiente del orden de claves
    const fp1 = computeExperimentFingerprint({ hyperparams: { b: 2, a: 1 }, baseModel: "Qwen3.5" });
    const fp2 = computeExperimentFingerprint({ hyperparams: { a: 1, b: 2 }, baseModel: "qwen3.5" });
    assert.equal(fp1, fp2);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("[Checkpoints] escritura atomica, rotacion keepLastN y fallback automatico ante checkpoint corrupto", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "kort-ckpt-"));
  try {
    const mgr = await openExperimentCheckpointManager({
      rootDir: tempDir,
      runId: "run-kort-001",
      experimentFingerprint: "fp-abc123",
      workstream: WORKSTREAMS.KORT_TRAINING,
      keepLastN: 2
    });

    await mgr.saveCheckpoint({ stage: "training", step: 10, epoch: 1, ccuSpentSoFar: 0.4, metrics: { loss: 1.9 } });
    const ckpt20 = await mgr.saveCheckpoint({ stage: "training", step: 20, epoch: 2, ccuSpentSoFar: 0.8, metrics: { loss: 1.4 } });
    const ckpt30 = await mgr.saveCheckpoint({ stage: "training", step: 30, epoch: 3, ccuSpentSoFar: 1.2, metrics: { loss: 1.1 } });

    // step 10 debe haber sido podado por keepLastN = 2
    assert.deepEqual(ckpt30.pruned, ["ckpt-step-00000010.json"]);

    // Simular corte/corrupcion en el checkpoint mas reciente (step 30)
    await writeFile(ckpt30.filePath, '{"schemaVersion":1,"payload":{"step":30},"payloadSha256":"CORRUPTO"}\n', "utf8");

    const recovered = await mgr.recoverLatestValidCheckpoint();
    assert.equal(recovered.found, true);
    assert.equal(recovered.recoveredFromFallback, true);
    assert.equal(recovered.corruptedSkipped.length, 1);
    assert.equal(recovered.checkpoint.step, 20);
    assert.equal(recovered.checkpoint.ccuSpentSoFar, 0.8);
    assert.equal(recovered.fileName, ckpt20.fileName);
    assert.equal(CHECKPOINT_SCHEMA_VERSION, 1);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("[Checkpoints] runResumableBatch reanuda tras caida y tras tope CCU sin duplicar items", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "kort-batch-"));
  try {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `syn-${i + 1}`, value: i + 1 }));
    const executedIds = [];

    // Ejecucion 1: se detiene por tope de presupuesto tras 4 items (0.4 CCU)
    const run1 = await runResumableBatch({
      rootDir: tempDir,
      runId: "synthetic-batch-01",
      items,
      checkpointEvery: 2,
      maxCcuForRun: 0.4,
      ccuPerItem: 0.1,
      processItem: async (item) => {
        executedIds.push(item.id);
        return item.value * 2;
      }
    });
    assert.equal(run1.completed, false);
    assert.equal(run1.stoppedForBudgetCap, true);
    assert.equal(run1.completedCount, 4);
    assert.equal(run1.ccuSpentSoFar, 0.4);

    // Ejecucion 2: simula fallo transitorio en el item 7 tras guardar checkpoint en el 6
    await assert.rejects(
      runResumableBatch({
        rootDir: tempDir,
        runId: "synthetic-batch-01",
        items,
        checkpointEvery: 2,
        maxCcuForRun: 2.0,
        ccuPerItem: 0.1,
        processItem: async (item) => {
          if (item.id === "syn-7") throw new Error("SIMULATED_COLAB_DISCONNECT");
          executedIds.push(item.id);
          return item.value * 2;
        }
      }),
      /SIMULATED_COLAB_DISCONNECT/
    );

    // Ejecucion 3: retoma exactamente desde syn-7 sin repetir syn-1..syn-6
    const run3 = await runResumableBatch({
      rootDir: tempDir,
      runId: "synthetic-batch-01",
      items,
      checkpointEvery: 2,
      maxCcuForRun: 2.0,
      ccuPerItem: 0.1,
      processItem: async (item) => {
        executedIds.push(item.id);
        return item.value * 2;
      }
    });
    assert.equal(run3.completed, true);
    assert.equal(run3.resumedFromCheckpoint, true);
    assert.equal(run3.completedCount, 10);
    assert.equal(run3.processedThisInvocation, 4); // syn-7, syn-8, syn-9, syn-10
    assert.equal(executedIds.length, 10); // CERO ejecuciones redundantes
    assert.equal(new Set(executedIds).size, 10);
    assert.equal(run3.results["syn-10"], 20);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("[Colab Runtime & Notebook] integra checkpoints en Drive, resume_from_checkpoint, guarda CCU y unassign()", async () => {
  const pySrc = await readFile(PYTHON_RUNTIME_PATH, "utf8");
  assert.match(pySrc, /auto_purchase_allowed:\s*bool\s*=\s*field\(default=False,\s*init=False\)/);
  assert.match(pySrc, /PREFLIGHT_ABORT_HIGH_TIER_GPU/);
  assert.match(pySrc, /PREFLIGHT_ABORT_REDUNDANT/);
  assert.match(pySrc, /def find_latest_valid_checkpoint/);
  assert.match(pySrc, /class KortColabCheckpointGuardCallback/);
  assert.match(pySrc, /class ResumableJsonlRunner/);
  assert.match(pySrc, /runtime\.unassign\(\)/);

  const nb = JSON.parse(await readFile(NOTEBOOK_PATH, "utf8"));
  const fullNb = nb.cells.map((c) => (c.source ?? []).join("")).join("\n");
  assert.match(fullNb, /RUN_AUTHORIZED_PILOT = False/);
  assert.match(fullNb, /ALLOW_HIGH_TIER_GPU = False/);
  assert.match(fullNb, /MAX_CCU_FOR_RUN/);
  assert.match(fullNb, /resume_from_checkpoint=resume_path/);
  assert.match(fullNb, /safe_unassign_colab_runtime/);
  assert.match(fullNb, /'auto_purchase_allowed': False/);
});
