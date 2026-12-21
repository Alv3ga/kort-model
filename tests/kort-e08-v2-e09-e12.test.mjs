import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { detectCrossSplitContamination, generateE08V2Bundle } from "../lab/data-foundry/e08/build-e08-v2.mjs";
import { convertSkydivDefectToSyntheticCase, generateE09E12Artifacts } from "../lab/data-foundry/e09-e12/build-e09-e12.mjs";

test("[E08 v2] dev separado de train, nuevo split val y 0% contaminacion semantica", async () => {
  const manifest = await generateE08V2Bundle();
  assert.equal(manifest.contaminationCheck.clean, true);
  assert.deepEqual(manifest.exports.sftTrainOnly.includedSplits, ["train"]);
  assert.ok(manifest.exports.sftTrainOnly.excludedSplits.includes("dev"));
  assert.ok(manifest.exports.sftTrainOnly.excludedSplits.includes("val"));
  assert.ok(manifest.exports.sftTrainOnly.excludedSplits.includes("heldout"));
  assert.ok(manifest.exports.sftTrainOnly.excludedSplits.includes("adversarial"));
  assert.equal(manifest.splits.val.count, 6);
  assert.equal(manifest.splits.heldout.count, 12);
  assert.equal(manifest.splits.adversarial.count, 8);

  const sftRows = (await readFile(path.resolve("lab/data-foundry/e08/datasets/v2/exports/e08-sft-train-only.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.equal(sftRows.length, 12);
  assert.ok(sftRows.every((r) => r.split === "train"));

  // Verificar que el detector captura duplicidad semantica entre splits distintos
  const leaky = detectCrossSplitContamination([
    { id: "a", split: "train", prompt: "Consulta mi calendario del 2026-12-21 al 2026-12-27" },
    { id: "b", split: "heldout", prompt: "Consulta mi calendario del 2026-12-21 al 2026-12-27" }
  ]);
  assert.equal(leaky.clean, false);
  assert.equal(leaky.findings.length, 1);
});

test("[E09-E12 M03c] suites sinteticas completas y conversion Skydiv con guarda PII", async () => {
  const manifest = await generateE09E12Artifacts();
  assert.equal(manifest.suites.E09.caseCount, 4);
  assert.equal(manifest.suites.E10.caseCount, 4);
  assert.equal(manifest.suites.E11.caseCount, 4);
  assert.equal(manifest.suites.E12.caseCount, 4);

  const converted = convertSkydivDefectToSyntheticCase({
    defectId: "UX-42",
    targetExperiment: "E09",
    category: "memory_correction",
    observedFailure: "Kort devolvió el horario antiguo tras reiniciar",
    sanitizedSyntheticPrompt: "Antes estudiaba los lunes, corrige a miércoles y confirma tras reiniciar.",
    expectedInvariant: "latest_confirmed_wins_after_restart"
  });
  assert.equal(converted.id, "skydiv-e09-UX-42");
  assert.equal(converted.piiFreeCertified, true);

  assert.throws(
    () =>
      convertSkydivDefectToSyntheticCase({
        defectId: "BAD-1",
        targetExperiment: "E09",
        category: "leak",
        observedFailure: "leak",
        sanitizedSyntheticPrompt: "Escribe a real@gmail.com",
        expectedInvariant: "none"
      }),
    /PRIVACY_BLOCK/
  );
});
