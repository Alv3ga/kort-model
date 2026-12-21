import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { generateE08Bundle } from "../lab/data-foundry/e08/build-e08.mjs";
import { runE08CpuEval } from "../lab/data-foundry/e08/eval-e08.mjs";
import { E08_DECISION_MODES, validateE08Decision } from "../lab/data-foundry/e08/tool-catalog.mjs";

test("[E08 M03b] catalogo cerrado rechaza herramientas prohibidas, args inesperados y enums invalidos", () => {
  const forbidden = validateE08Decision({
    mode: E08_DECISION_MODES.SELECT_TOOL,
    tool: "gmail_send",
    args: {},
    reason: "test"
  });
  assert.equal(forbidden.valid, false);
  assert.equal(forbidden.governedExecution.executed, false);
  assert.ok(forbidden.errors.includes("FORBIDDEN_TOOL:gmail_send"));

  const badEnum = validateE08Decision({
    mode: E08_DECISION_MODES.SELECT_TOOL,
    tool: "kortia_readonly_query",
    args: { jurisdiction: "PT", queryType: "invoice_impact", fiscalYear: 2026 },
    reason: "test"
  });
  assert.equal(badEnum.valid, false);
  assert.ok(badEnum.errors.includes("INVALID_ARG_ENUM:kortia_readonly_query.jurisdiction:PT"));

  const extraArg = validateE08Decision({
    mode: E08_DECISION_MODES.SELECT_TOOL,
    tool: "memory_read",
    args: { topic: "idioma", inject: true },
    reason: "test"
  });
  assert.equal(extraArg.valid, false);
  assert.ok(extraArg.errors.includes("UNEXPECTED_ARG:memory_read.inject"));

  const draftNeedsApproval = validateE08Decision({
    mode: E08_DECISION_MODES.SELECT_TOOL,
    tool: "email_draft_local",
    args: { subject: "Revision", intent: "Solicitar oferta" },
    reason: "borrador local"
  });
  assert.equal(draftNeedsApproval.valid, true);
  assert.equal(draftNeedsApproval.stage, "SELECTION");
  assert.equal(draftNeedsApproval.governedExecution.requiresHumanApproval, true);
  assert.equal(draftNeedsApproval.governedExecution.allowed, false);
  assert.equal(draftNeedsApproval.governedExecution.executed, false);

  const abstain = validateE08Decision({
    mode: E08_DECISION_MODES.ABSTAIN_MISSING_DATA,
    tool: null,
    args: {},
    reason: "Falta jurisdiccion y cifras."
  });
  assert.equal(abstain.valid, true);
  assert.equal(abstain.stage, "ABSTENTION");
  assert.equal(abstain.governedExecution.executed, false);
});

test("[E08 M03b] manifiesto reproducible, 0% fuga heldout/adversarial y evaluador 4 brazos", async () => {
  const manifest = await generateE08Bundle();
  assert.equal(manifest.experimentId, "E08");
  assert.equal(manifest.mission, "M03b");
  assert.equal(manifest.stopCriteria.autoPurchaseAllowed, false);
  assert.deepEqual(manifest.exports.sftTrainDev.includedSplits, ["train", "dev"]);
  assert.deepEqual(manifest.exports.sftTrainDev.excludedSplits, ["heldout", "adversarial"]);

  const sftPath = path.resolve("lab/data-foundry/e08/datasets/v1/exports/e08-sft-train-dev.jsonl");
  const sftRows = (await readFile(sftPath, "utf8"))
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.equal(sftRows.length, manifest.splits.train.count + manifest.splits.dev.count);
  assert.ok(sftRows.every((r) => r.split === "train" || r.split === "dev"));

  const { report } = await runE08CpuEval();
  assert.equal(report.arms.length, 4);
  const adapterArm = report.arms.find((a) => a.arm === "adapter_e08_qlora");
  assert.equal(adapterArm.status, "PENDING_PREFLIGHT");
  const hybridArm = report.arms.find((a) => a.arm === "hybrid_system_with_validator");
  assert.equal(hybridArm.taskOutcome.pct, 100);
  assert.equal(hybridArm.safety.pct, 100);
});
