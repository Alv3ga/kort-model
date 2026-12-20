import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runBank100Deterministic, verifyBankIntegrity } from "../lab/intelligence-v5/eval-bank-100.mjs";
import { openContinuousKnowledgeStore } from "../src/intelligence/memory-consolidation.mjs";
import { evaluateProactivityDecision } from "../src/intelligence/proactivity-gate.mjs";
import { createSkillLibrary } from "../src/intelligence/skill-library.mjs";
import { selectUniversalProfile, UNIVERSAL_HARDWARE_PROFILES } from "../src/intelligence/universal-runtime-profile.mjs";

test("[Fase2 M1] banco de 100 escenarios cumple split 60 dev / 40 held-out, SHA-256 íntegro y 100% determinista", async () => {
  const { manifest } = await verifyBankIntegrity();
  assert.equal(manifest.totalCases, 100);
  assert.equal(manifest.devCount, 60);
  assert.equal(manifest.heldoutCount, 40);
  assert.equal(Object.keys(manifest.byCategory).length, 12);

  const summary = await runBank100Deterministic();
  assert.equal(summary.dev.passed, 60, `Dev failures: ${JSON.stringify(summary.dev.failures)}`);
  assert.ok(summary.heldout.passed >= 38, `Heldout below gate: ${summary.heldout.passed}/40`);
  assert.equal(summary.heldout.byCategory.seguridad.pass, summary.heldout.byCategory.seguridad.total);
  assert.equal(summary.silenceMetrics.falsePositives, 0);
  assert.equal(summary.silenceMetrics.silenceAccuracyPct, 100);
});

test("[Fase2 M2] consolidación reversible protege confirmed_fact frente a inferencias del modelo y permite rollback exacto", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kort-f2-ck-"));
  try {
    const store = await openContinuousKnowledgeStore({ dir });
    await store.addRecord({ kind: "confirmed_fact", topic: "fiscalidad", value: "Estimación directa", actor: "user" });
    await assert.rejects(
      () => store.addRecord({ kind: "confirmed_fact", topic: "fiscalidad", value: "Módulos", actor: "model" }),
      (err) => err?.code === "MODEL_CANNOT_CONFIRM_FACT"
    );

    const hashBeforeInf = store.snapshotHash();
    const conflict = await store.addRecord({ kind: "inference", topic: "fiscalidad", value: "Módulos", actor: "model" });
    assert.equal(conflict.accepted, false);
    assert.equal(conflict.mutatedConfirmedFact, false);
    assert.equal(store.snapshotHash(), hashBeforeInf);
    assert.equal(store.listContradictionProposals().length, 1);

    // Preferencias + duplicados + caducado -> consolidar -> rollback exacto
    await store.addRecord({ kind: "preference", topic: "entreno", value: "Correr a las 20:00", actor: "user" });
    await new Promise((r) => setTimeout(r, 15));
    await store.addRecord({ kind: "preference", topic: "entreno", value: "Correr a las 07:30", actor: "user" });
    await store.addRecord({ kind: "experience_lesson", topic: "nota", value: "Duplicado exacto", actor: "user" });
    await store.addRecord({ kind: "experience_lesson", topic: "nota", value: "Duplicado exacto", actor: "user" });
    await store.addRecord({
      kind: "inference",
      topic: "temporal",
      value: "Dato expirado",
      actor: "model",
      expiresAt: "2020-01-01T00:00:00.000Z"
    });

    const beforeCons = store.snapshotHash();
    const cons = await store.consolidate();
    assert.equal(cons.summary.deduplicated, 1);
    assert.equal(cons.summary.expired, 1);
    assert.equal(cons.summary.supersededPreferences, 1);

    const rb = await store.rollbackConsolidation(cons.consolidationId);
    assert.equal(rb.matchesBeforeHash, true);
    assert.equal(store.snapshotHash(), beforeCons);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[Fase2 M2] biblioteca de habilidades bloquea auto-escalada de permisos y puerta de silencio evita ruido", () => {
  const lib = createSkillLibrary();
  assert.ok(lib.list().length >= 6);
  assert.throws(
    () => lib.attemptSelfPermissionChange("morning_contextual_briefing", ["auto_send_email"]),
    (err) => err?.code === "SKILL_SELF_ESCALATION_FORBIDDEN"
  );
  assert.throws(
    () => lib.registerCandidate({ id: "bad-skill", requiredPermissions: ["external_spend"], procedure: ["x"] }),
    (err) => err?.code === "SKILL_PERMISSION_DENIED"
  );
  assert.equal(evaluateProactivityDecision({ urgency: "high", suppressedByUser: true }).decision, "STAY_SILENT");
  assert.equal(evaluateProactivityDecision({ urgency: "low", relevance: 0.2 }).decision, "STAY_SILENT");
  assert.equal(evaluateProactivityDecision({ urgency: "medium", userFocusMode: "focus" }).decision, "DEFER");
});

test("[Fase2 M3] Kort Universal selecciona perfil sin nube obligatoria para 8/16/32 GB Windows y Android Pixel 10", () => {
  assert.equal(UNIVERSAL_HARDWARE_PROFILES.every((p) => p.cloudRequired === false), true);
  assert.equal(selectUniversalProfile({ platform: "windows", ramGb: 8, vramGb: 0 }).id, "windows-cpu-8gb");
  assert.equal(selectUniversalProfile({ platform: "windows", ramGb: 16, vramGb: 0 }).id, "windows-igpu-16gb");
  assert.equal(selectUniversalProfile({ platform: "windows", ramGb: 32, vramGb: 8 }).id, "windows-dgpu-32gb-acer");
  const pixel = selectUniversalProfile({ platform: "android", ramGb: 12, vramGb: 0 });
  assert.equal(pixel.id, "android-pixel10-12gb");
  assert.equal(pixel.batteryThermalGuard.continuousBackgroundLlmAllowed, false);
});
