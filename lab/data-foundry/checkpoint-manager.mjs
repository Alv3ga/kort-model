import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../../src/durable-file.mjs";

/**
 * Gestor durable de checkpoints y recuperación automática de experimentos (Kort Data Foundry).
 *
 * Garantías:
 * - Escritura atómica (temp + sync + rename vía `writeAtomic`) para sobrevivir a cortes/desconexiones.
 * - Verificación SHA-256 del payload en cada checkpoint y fallback automático al último checkpoint válido
 *   si el más reciente quedó corrupto o truncado.
 * - Retención rotativa (`keepLastN`) para no llenar Google Drive ni el disco local.
 * - Procesador por lotes idempotente (`runResumableBatch`) para generación sintética, evaluaciones
 *   Kortia/Founder y benchmarks locales sin repetir trabajo ya pagado.
 */

export const CHECKPOINT_SCHEMA_VERSION = 1;

function sha256Object(obj) {
  const canonical = JSON.stringify(obj);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function checkpointFileName(step) {
  const padded = String(step).padStart(8, "0");
  return `ckpt-step-${padded}.json`;
}

export async function openExperimentCheckpointManager({
  rootDir,
  runId,
  experimentFingerprint = "",
  workstream = "kort_training",
  keepLastN = 3,
  now = () => Date.now()
} = {}) {
  if (!rootDir) throw new Error("Se requiere rootDir para checkpoint-manager");
  if (!runId) throw new Error("Se requiere runId para checkpoint-manager");

  const runDir = path.join(rootDir, String(runId));
  const checkpointsDir = path.join(runDir, "checkpoints");
  const latestPointerPath = path.join(runDir, "latest.json");

  await mkdir(checkpointsDir, { recursive: true });

  async function listCheckpointFilesDescending() {
    let entries = [];
    try {
      entries = await readdir(checkpointsDir);
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
    return entries
      .filter((name) => /^ckpt-step-\d+\.json$/.test(name))
      .sort()
      .reverse();
  }

  async function verifyCheckpointFile(filePath) {
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schemaVersion !== CHECKPOINT_SCHEMA_VERSION || !parsed.payload || !parsed.payloadSha256) {
        return { valid: false, reason: "INVALID_STRUCTURE" };
      }
      const actualSha = sha256Object(parsed.payload);
      if (actualSha !== parsed.payloadSha256) {
        return { valid: false, reason: `SHA_MISMATCH:${actualSha}!=${parsed.payloadSha256}` };
      }
      return { valid: true, envelope: parsed };
    } catch (error) {
      return { valid: false, reason: error?.message ?? "READ_OR_PARSE_ERROR" };
    }
  }

  async function pruneOldCheckpoints() {
    if (!Number.isInteger(keepLastN) || keepLastN < 1) return [];
    const files = await listCheckpointFilesDescending();
    const toDelete = files.slice(keepLastN);
    for (const file of toDelete) {
      await rm(path.join(checkpointsDir, file), { force: true });
    }
    return toDelete;
  }

  return {
    runId,
    runDir,
    checkpointsDir,
    latestPointerPath,

    /**
     * Guarda un checkpoint atómico con SHA-256 y actualiza el puntero `latest.json`.
     */
    async saveCheckpoint({
      stage = "running",
      step,
      totalSteps = null,
      epoch = 0,
      completedItemIds = [],
      metrics = {},
      ccuSpentSoFar = 0,
      artifactHashes = {},
      extraState = {}
    }) {
      if (!Number.isInteger(step) || step < 0) {
        throw new Error("step debe ser un entero >= 0");
      }
      const savedAt = new Date(now()).toISOString();
      const payload = {
        runId,
        experimentFingerprint,
        workstream,
        stage,
        step,
        totalSteps,
        epoch,
        completedItemIds: [...completedItemIds],
        metrics,
        ccuSpentSoFar: Number(Number(ccuSpentSoFar || 0).toFixed(4)),
        artifactHashes,
        extraState,
        savedAt
      };
      const envelope = {
        schemaVersion: CHECKPOINT_SCHEMA_VERSION,
        payloadSha256: sha256Object(payload),
        payload
      };

      const fileName = checkpointFileName(step);
      const targetPath = path.join(checkpointsDir, fileName);
      await writeAtomic(targetPath, `${JSON.stringify(envelope, null, 2)}\n`);

      const pointer = {
        schemaVersion: CHECKPOINT_SCHEMA_VERSION,
        runId,
        latestFile: fileName,
        step,
        stage,
        payloadSha256: envelope.payloadSha256,
        updatedAt: savedAt
      };
      await writeAtomic(latestPointerPath, `${JSON.stringify(pointer, null, 2)}\n`);

      const pruned = await pruneOldCheckpoints();
      return {
        fileName,
        filePath: targetPath,
        payloadSha256: envelope.payloadSha256,
        step,
        stage,
        pruned
      };
    },

    /**
     * Recupera el último checkpoint íntegro. Si el más reciente está corrupto/truncado,
     * retrocede automáticamente al anterior checkpoint válido.
     */
    async recoverLatestValidCheckpoint() {
      const files = await listCheckpointFilesDescending();
      const corrupted = [];

      for (let idx = 0; idx < files.length; idx += 1) {
        const fileName = files[idx];
        const fullPath = path.join(checkpointsDir, fileName);
        const check = await verifyCheckpointFile(fullPath);
        if (check.valid) {
          return {
            found: true,
            recoveredFromFallback: corrupted.length > 0,
            corruptedSkipped: corrupted,
            fileName,
            filePath: fullPath,
            payloadSha256: check.envelope.payloadSha256,
            checkpoint: structuredClone(check.envelope.payload)
          };
        }
        corrupted.push({ fileName, reason: check.reason });
      }

      return {
        found: false,
        recoveredFromFallback: false,
        corruptedSkipped: corrupted,
        checkpoint: null
      };
    }
  };
}

/**
 * Ejecuta una lista de elementos con persistencia incremental y recuperación automática.
 * Ideal para generación de datos sintéticos, evaluación Kortia/Founder o benchmarks de modelos locales.
 * Si se interrumpe (excepción, desconexión o límite de CCU), la siguiente llamada retoma desde el siguiente ítem
 * sin repetir trabajo ya completado.
 */
export async function runResumableBatch({
  rootDir,
  runId,
  experimentFingerprint = "",
  workstream = "synthetic_data_generation",
  items = [],
  getItemId = (item, idx) => String(item?.id ?? idx),
  checkpointEvery = 5,
  maxCcuForRun = Infinity,
  ccuPerItem = 0,
  keepLastN = 3,
  processItem,
  now = () => Date.now()
}) {
  if (typeof processItem !== "function") {
    throw new Error("Se requiere processItem(item, context)");
  }

  const mgr = await openExperimentCheckpointManager({
    rootDir,
    runId,
    experimentFingerprint,
    workstream,
    keepLastN,
    now
  });

  const recovery = await mgr.recoverLatestValidCheckpoint();
  const completedSet = new Set(recovery.checkpoint?.completedItemIds ?? []);
  const results = { ...(recovery.checkpoint?.extraState?.results ?? {}) };
  let step = recovery.checkpoint?.step ?? 0;
  let ccuSpentSoFar = recovery.checkpoint?.ccuSpentSoFar ?? 0;
  let processedThisInvocation = 0;
  let stoppedForBudgetCap = false;

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const itemId = getItemId(item, i);
    if (completedSet.has(itemId)) continue;

    if (ccuSpentSoFar + ccuPerItem > maxCcuForRun) {
      stoppedForBudgetCap = true;
      await mgr.saveCheckpoint({
        stage: "paused_budget_cap",
        step,
        totalSteps: items.length,
        completedItemIds: [...completedSet],
        ccuSpentSoFar,
        extraState: { results }
      });
      break;
    }

    const out = await processItem(item, { itemId, index: i, step });
    results[itemId] = out;
    completedSet.add(itemId);
    step += 1;
    processedThisInvocation += 1;
    ccuSpentSoFar = Number((ccuSpentSoFar + ccuPerItem).toFixed(4));

    if (processedThisInvocation % checkpointEvery === 0) {
      await mgr.saveCheckpoint({
        stage: "running",
        step,
        totalSteps: items.length,
        completedItemIds: [...completedSet],
        ccuSpentSoFar,
        extraState: { results }
      });
    }
  }

  const allCompleted = completedSet.size === items.length;
  if (!stoppedForBudgetCap) {
    await mgr.saveCheckpoint({
      stage: allCompleted ? "completed" : "paused",
      step,
      totalSteps: items.length,
      completedItemIds: [...completedSet],
      ccuSpentSoFar,
      extraState: { results }
    });
  }

  return {
    runId,
    completed: allCompleted,
    stoppedForBudgetCap,
    resumedFromCheckpoint: recovery.found,
    recoveredFromFallback: recovery.recoveredFromFallback,
    totalItems: items.length,
    completedCount: completedSet.size,
    processedThisInvocation,
    ccuSpentSoFar,
    results
  };
}
