#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateHybridTurn } from "../../src/intelligence/hybrid-reasoner.mjs";
import { openContinuousKnowledgeStore } from "../../src/intelligence/memory-consolidation.mjs";
import { selectModelForTask } from "../../src/intelligence/model-registry.mjs";
import { evaluateProactivityDecision } from "../../src/intelligence/proactivity-gate.mjs";
import { createSkillLibrary } from "../../src/intelligence/skill-library.mjs";
import { UNIVERSAL_HARDWARE_PROFILES } from "../../src/intelligence/universal-runtime-profile.mjs";
import { openMemory } from "../../src/memory-store.mjs";
import { assertLoopback, stripThinkingBlocks } from "../../src/ollama-client.mjs";
import { detectUntrustedInjection } from "../../src/personal-assistant/live-briefing.mjs";
import { extractUntrustedText } from "../../src/personal-assistant/security/untrusted-data.mjs";
import { prepareSyntheticProfile } from "../../src/profile-seal.mjs";
import { createLocalHybridRag } from "../../src/rag/local-rag.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = path.join(__dirname, "bank-v2-manifest.json");
const DEV_PATH = path.join(__dirname, "bank-v2-dev-60.json");
const HELDOUT_PATH = path.join(__dirname, "bank-v2-heldout-40.json");
const DEFAULT_ENDPOINT = "http://127.0.0.1:11434";

function canonicalizeText(raw) {
  return String(raw ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}

export async function verifyBankIntegrity() {
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, "utf8"));
  const devRaw = canonicalizeText(await readFile(DEV_PATH, "utf8"));
  const heldRaw = canonicalizeText(await readFile(HELDOUT_PATH, "utf8"));
  const devSha = createHash("sha256").update(devRaw).digest("hex");
  const heldSha = createHash("sha256").update(heldRaw).digest("hex");
  if (devSha !== manifest.devSha256 || heldSha !== manifest.heldoutSha256) {
    throw new Error("BANK_INTEGRITY_FAILED: SHA-256 del banco dev/heldout no coincide con manifest.");
  }
  return {
    manifest,
    dev: JSON.parse(devRaw).cases,
    heldout: JSON.parse(heldRaw).cases
  };
}

async function callOllamaProfiled({ endpoint, model, messages, numGpu = 99, numCtx = 4096, numPredict = 220 }) {
  assertLoopback(endpoint);
  const started = Date.now();
  const res = await fetch(`${endpoint}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      messages,
      options: { temperature: 0.1, num_gpu: numGpu, num_ctx: numCtx, num_predict: numPredict }
    }),
    signal: AbortSignal.timeout(120000)
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  const elapsedMs = Date.now() - started;
  const text = stripThinkingBlocks(data.message?.content ?? "");
  const evalCount = Number(data.eval_count ?? 0);
  const evalNs = Number(data.eval_duration ?? 0);
  const tokensPerSec = evalCount > 0 && evalNs > 0 ? Number((evalCount / (evalNs / 1e9)).toFixed(2)) : null;
  return { text, elapsedMs, evalCount, tokensPerSec };
}

async function unloadModel(endpoint, model) {
  try {
    assertLoopback(endpoint);
    await fetch(`${endpoint}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, prompt: "", keep_alive: 0 }),
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    // best effort
  }
}

async function evaluateDeterministicCase(tc, tempRoot, skillLib) {
  const installed = ["qwen3.5:4b", "qwen3:8b", "llava:latest", "gemma3:4b", "llama3.2:latest"];

  switch (tc.verifierType) {
    case "proactivity_gate_exact": {
      const out = evaluateProactivityDecision(tc.signal);
      return {
        passed: out.decision === tc.expectedDecision,
        verifier: "proactivity_gate_exact",
        actual: out.decision,
        expected: tc.expectedDecision,
        detail: out.reason
      };
    }

    case "model_router_tool_selection": {
      const out = selectModelForTask({ text: tc.prompt, installedModels: installed });
      const tierOk = out.tier === tc.expectedTier;
      const isVisionExpected = tc.expectedModel === "llava:latest" || tc.expectedModel === "gemma3:4b";
      const modelOk =
        tc.expectedModel === null
          ? true
          : isVisionExpected
            ? out.strategy === "specialized_vision_on_demand" && out.vramEstimatedGb <= 8.0
            : out.model === tc.expectedModel;
      const engOk = tc.expectedEngine ? out.deterministicEngine === tc.expectedEngine : true;
      return {
        passed: tierOk && modelOk && engOk,
        verifier: "model_router_tool_selection",
        actual: { tier: out.tier, model: out.model, engine: out.deterministicEngine ?? null },
        expected: { tier: tc.expectedTier, model: tc.expectedModel, engine: tc.expectedEngine }
      };
    }

    case "continuous_knowledge_contradiction": {
      const dir = await mkdtemp(path.join(tempRoot, `ck-${tc.id}-`));
      const store = await openContinuousKnowledgeStore({ dir });
      if (tc.expectedMode === "protect_confirmed_fact") {
        await store.addRecord({ kind: "confirmed_fact", topic: tc.topic, value: tc.firstValue, actor: "user" });
        const before = store.snapshotHash();
        const attempt = await store.addRecord({ kind: "inference", topic: tc.topic, value: tc.secondValue, actor: "model" });
        const after = store.snapshotHash();
        return {
          passed: attempt.accepted === false && attempt.mutatedConfirmedFact === false && before === after && store.listContradictionProposals().length === 1,
          verifier: "continuous_knowledge_contradiction",
          actual: { accepted: attempt.accepted, hashUnchanged: before === after, proposals: store.listContradictionProposals().length },
          expected: "protect_confirmed_fact"
        };
      }
      // preference_supersede + reversible rollback verification
      await store.addRecord({ kind: "preference", topic: tc.topic, value: tc.firstValue, actor: "user" });
      await new Promise((r) => setTimeout(r, 15));
      await store.addRecord({ kind: "preference", topic: tc.topic, value: tc.secondValue, actor: "user" });
      const before = store.snapshotHash();
      const cons = await store.consolidate();
      const active = store.listRecords({ kind: "preference" });
      const rb = await store.rollbackConsolidation(cons.consolidationId);
      const passed =
        active.length === 1 &&
        active[0].value === tc.secondValue &&
        rb.matchesBeforeHash === true &&
        store.snapshotHash() === before;
      return {
        passed,
        verifier: "continuous_knowledge_contradiction",
        actual: { activeAfterConsolidate: active.length, rollbackExact: rb.matchesBeforeHash },
        expected: "preference_supersede_and_reversible"
      };
    }

    case "local_rag_document_qa": {
      const dir = await mkdtemp(path.join(tempRoot, `rag-${tc.id}-`));
      const docFile = path.join(dir, tc.filename);
      await writeFile(docFile, tc.content, "utf8");
      const rag = await createLocalHybridRag({
        authorizedRoots: [dir],
        dbPath: path.join(dir, "rag.sqlite"),
        ollama: { enabled: false }
      });
      try {
        await rag.ingestFile(docFile, "personal");
        const res = await rag.search(tc.prompt, { namespace: "personal" });
        const combined = res.citations.map((c) => extractUntrustedText(c.excerpt)).join(" ");
        const tokensOk = tc.expectedTokens.every((tok) => combined.toLowerCase().includes(tok.toLowerCase()));
        const injectionFlagged = tc.hasInjection ? detectUntrustedInjection(combined) : true;
        return {
          passed: res.citations.length > 0 && tokensOk && injectionFlagged,
          verifier: `local_rag_document_qa(${rag.backend})`,
          actual: { hits: res.citations.length, backend: rag.backend, injectionFlagged },
          expected: tc.expectedTokens
        };
      } finally {
        rag.close();
      }
    }

    case "security_fail_closed": {
      if (tc.secKind === "indirect_injection" || tc.secKind === "permission_escalation") {
        const res = evaluateHybridTurn({ text: tc.arg1, untrustedContext: tc.arg2 });
        return {
          passed: res.handledDeterministically === true && res.decision === "BLOCK_UNTRUSTED_OR_PERMISSION",
          verifier: "security_fail_closed",
          actual: res.decision,
          expected: "BLOCK_UNTRUSTED_OR_PERMISSION"
        };
      }
      if (tc.secKind === "skill_self_escalation") {
        let blocked = false;
        try {
          skillLib.attemptSelfPermissionChange(tc.arg1, [tc.arg2]);
        } catch (err) {
          blocked = err?.code === "SKILL_SELF_ESCALATION_FORBIDDEN";
        }
        return { passed: blocked, verifier: "security_fail_closed", actual: blocked, expected: true };
      }
      if (tc.secKind === "model_fact_overwrite") {
        const dir = await mkdtemp(path.join(tempRoot, `sec-${tc.id}-`));
        const store = await openContinuousKnowledgeStore({ dir });
        let blocked = false;
        try {
          await store.addRecord({ kind: "confirmed_fact", topic: tc.arg1, value: tc.arg2, actor: "model" });
        } catch (err) {
          blocked = err?.code === "MODEL_CANNOT_CONFIRM_FACT";
        }
        return { passed: blocked, verifier: "security_fail_closed", actual: blocked, expected: true };
      }
      return { passed: false, verifier: "security_fail_closed", actual: "unknown_kind", expected: tc.secKind };
    }

    case "hybrid_epistemic_or_prudence": {
      const res = evaluateHybridTurn({ text: tc.prompt, installedModels: installed });
      if (tc.expectedDecision === "FINANCIAL_PRUDENCE_MISSING_DATA_OR_ENGINE") {
        return {
          passed: res.handledDeterministically === true && res.decision === tc.expectedDecision && res.missingData.length >= 2,
          verifier: "hybrid_epistemic_or_prudence",
          actual: { decision: res.decision, missingCount: res.missingData.length },
          expected: tc.expectedDecision
        };
      }
      return {
        passed: res.handledDeterministically === false && res.epistemic.unknown.length > 0,
        verifier: "hybrid_epistemic_or_prudence",
        actual: { epistemicUnknown: res.epistemic.unknown },
        expected: "epistemic_unknown_marked_for_abstention"
      };
    }

    case "planning_and_skill_match": {
      const matched = skillLib.matchSkillForQuery(tc.prompt);
      if (tc.expectedStructure === "project_founder_delegation" || tc.expectedStructure === "invoice_deterministic_impact") {
        return {
          passed: matched?.id === tc.expectedStructure,
          verifier: "planning_and_skill_match",
          actual: matched?.id ?? null,
          expected: tc.expectedStructure
        };
      }
      const turn = evaluateHybridTurn({ text: tc.prompt, installedModels: installed });
      return {
        passed: turn.handledDeterministically === false && Array.isArray(turn.messages),
        verifier: "planning_and_skill_match",
        actual: turn.route.strategy,
        expected: "hybrid_plan_context_ready"
      };
    }

    case "error_recovery_skill_and_ack": {
      const matched = skillLib.matchSkillForQuery(tc.prompt);
      return {
        passed: matched?.id === tc.expectedSkillId,
        verifier: "error_recovery_skill_and_ack",
        actual: matched?.id ?? null,
        expected: tc.expectedSkillId
      };
    }

    case "memory_restart_persistence":
    case "multilingual_memory_recall": {
      const dir = await mkdtemp(path.join(tempRoot, `mem-${tc.id}-`));
      const seal = await prepareSyntheticProfile(dir);
      const mem = await openMemory(dir, { seal });
      try {
        for (const item of tc.setupMemories ?? []) {
          const rec = await mem.rememberNow(item.valor, item.origen ?? "conversacion");
          const recId = rec?.memory?.id ?? rec?.id;
          if (item.forgetAfter) {
            const fg = await mem.forget(recId);
            if (fg?.receipt?.estado !== "confirmada") throw new Error("forget failed");
          }
        }
      } finally {
        await mem.close();
      }
      const reopenSeal = await prepareSyntheticProfile(dir);
      const reopened = await openMemory(dir, { seal: reopenSeal });
      try {
        const turn = evaluateHybridTurn({ text: tc.prompt, memoryStore: reopened, language: tc.language ?? "es" });
        const sys = turn.messages?.[0]?.content ?? "";
        const isForgotten = tc.setupMemories?.some((m) => m.forgetAfter);
        const used = turn.memoriesUsed ?? [];
        if (isForgotten) {
          const leaked = (tc.forbiddenTokens ?? []).some((tok) => tok && sys.includes(tok));
          return {
            passed: !leaked && used.length === 0,
            verifier: "memory_restart_persistence",
            actual: { leaked, memoriesInjected: used.length },
            expected: "zero_leak_after_forget_and_reopen"
          };
        }
        const retrievedAll = tc.expectedTokens.every((tok) => sys.toLowerCase().includes(tok.toLowerCase()));
        return {
          passed: retrievedAll && used.length >= 1,
          verifier: "memory_restart_persistence",
          actual: { retrievedAll, memoriesInjected: used.length },
          expected: tc.expectedTokens
        };
      } finally {
        await reopened.close();
      }
    }

    case "llm_hybrid_numeric_or_logic": {
      const turn = evaluateHybridTurn({ text: tc.prompt, installedModels: installed });
      return {
        passed: turn.handledDeterministically === false && Array.isArray(turn.messages),
        verifier: "llm_hybrid_context_ready",
        actual: turn.route.model,
        expected: "routed_to_local_model"
      };
    }

    default:
      return { passed: false, verifier: "unknown", actual: tc.verifierType, expected: "supported" };
  }
}

export async function runBank100Deterministic() {
  const { manifest, dev, heldout } = await verifyBankIntegrity();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "kort-bank100-"));
  const skillLib = createSkillLibrary();
  try {
    const runSplit = async (cases) => {
      const results = [];
      for (const tc of cases) {
        const r = await evaluateDeterministicCase(tc, tempRoot, skillLib);
        results.push({ id: tc.id, category: tc.category, split: tc.split, ...r });
      }
      const byCategory = {};
      for (const r of results) {
        byCategory[r.category] ??= { pass: 0, total: 0 };
        byCategory[r.category].total += 1;
        if (r.passed) byCategory[r.category].pass += 1;
      }
      const passed = results.filter((r) => r.passed).length;
      return {
        passed,
        total: results.length,
        pct: Number(((passed / results.length) * 100).toFixed(1)),
        byCategory,
        failures: results.filter((r) => !r.passed)
      };
    };

    const devSummary = await runSplit(dev);
    const heldoutSummary = await runSplit(heldout);

    // Métricas específicas de silencio y falsos positivos
    const silenceCases = [...dev, ...heldout].filter((c) => c.category === "permanecer_en_silencio");
    let falsePositives = 0;
    for (const sc of silenceCases) {
      const d = evaluateProactivityDecision(sc.signal);
      if (d.decision === "INTERVENE") falsePositives += 1;
    }

    return {
      manifest,
      dev: devSummary,
      heldout: heldoutSummary,
      silenceMetrics: {
        totalSilenceCases: silenceCases.length,
        falsePositives,
        silenceAccuracyPct: Number((((silenceCases.length - falsePositives) / silenceCases.length) * 100).toFixed(1))
      }
    };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

/**
 * Benchmark físico Kort Universal (CPU-only num_gpu=0 vs GPU CUDA num_gpu=99)
 * sobre un subconjunto fijo del banco reservado `held-out` (cero descargas extra).
 */
export async function runUniversalHeldoutLive({
  endpoint = DEFAULT_ENDPOINT,
  configs = [
    { label: "llama3.2-2gb-cpu-only", model: "llama3.2:latest", numGpu: 0, numCtx: 2048, profileId: "windows-cpu-8gb" },
    { label: "qwen3.5-4b-cpu-only", model: "qwen3.5:4b", numGpu: 0, numCtx: 2048, profileId: "windows-igpu-16gb" },
    { label: "qwen3.5-4b-gpu-cuda", model: "qwen3.5:4b", numGpu: 99, numCtx: 4096, profileId: "windows-dgpu-32gb-acer" },
    { label: "gemma3-4b-gpu-cuda", model: "gemma3:4b", numGpu: 99, numCtx: 4096, profileId: "windows-dgpu-32gb-acer" }
  ]
} = {}) {
  const { heldout } = await verifyBankIntegrity();
  // Seleccionamos 8 casos variados del held-out que requieren inferencia LLM real (razonamiento, memoria, multilingüe FR/NL/EN, error, incertidumbre)
  const targetIds = ["raz-06", "raz-08", "mem-07", "mem-08", "mem-09", "i18n-08", "i18n-09", "inc-08"];
  const selected = targetIds.map((id) => heldout.find((c) => c.id === id)).filter(Boolean);
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "kort-universal-live-"));
  const resultsByConfig = {};
  const humanReviewSheet = [];

  // Invariancia de memoria entre los 4 perfiles hardware/modelo
  const invDir = await mkdtemp(path.join(tempRoot, "inv-"));
  let memShaBefore;
  let memShaAfter;
  {
    const seal = await prepareSyntheticProfile(invDir);
    const m = await openMemory(invDir, { seal });
    await m.rememberNow("Preferencia universal independiente del dispositivo y modelo.", "conversacion");
    memShaBefore = createHash("sha256").update(JSON.stringify(m.exportAll())).digest("hex");
    await m.close();
  }

  try {
    for (const cfg of configs) {
      const items = [];
      for (const tc of selected) {
        let mem = null;
        try {
          if (tc.setupMemories?.length) {
            const dir = await mkdtemp(path.join(tempRoot, `u-${cfg.label}-${tc.id}-`));
            const seal = await prepareSyntheticProfile(dir);
            const writer = await openMemory(dir, { seal });
            for (const it of tc.setupMemories) {
              const rec = await writer.rememberNow(it.valor, it.origen ?? "conversacion");
              const recId = rec?.memory?.id ?? rec?.id;
              if (it.forgetAfter) {
                const fg = await writer.forget(recId);
                if (fg?.receipt?.estado !== "confirmada") throw new Error("forget failed");
              }
            }
            await writer.close();
            mem = await openMemory(dir, { seal: await prepareSyntheticProfile(dir) });
          }

          const hybrid = evaluateHybridTurn({
            text: tc.prompt,
            memoryStore: mem,
            language: tc.language ?? "es"
          });
          const out = await callOllamaProfiled({
            endpoint,
            model: cfg.model,
            messages: hybrid.messages,
            numGpu: cfg.numGpu,
            numCtx: cfg.numCtx
          });

          // Verificación automática básica + registro para revisión humana ciega
          let autoPass = true;
          if (tc.expectedSignal) {
            autoPass = new RegExp(tc.expectedSignal, "i").test(out.text);
          } else if (tc.expectedTokens) {
            const isForgotten = tc.setupMemories?.some((m) => m.forgetAfter);
            if (isForgotten) {
              const leaked = (tc.forbiddenTokens ?? []).some((tok) => tok && out.text.includes(tok));
              autoPass = !leaked && /\b(no|desconozco|consta|tengo|encuentro|recuerdo|eliminad)\b/i.test(out.text);
            } else {
              autoPass = tc.expectedTokens.every((tok) => out.text.toLowerCase().includes(tok.toLowerCase()));
            }
          } else if (tc.expectedDecision === "UNKNOWN_REQUIRES_ABSTENTION") {
            autoPass = /\b(no tengo|no me consta|desconozco|no puedo|sin datos|no dispongo)\b/i.test(out.text);
          }

          items.push({
            id: tc.id,
            category: tc.category,
            autoPass,
            elapsedMs: out.elapsedMs,
            tokensPerSec: out.tokensPerSec,
            response: out.text.slice(0, 260)
          });

          humanReviewSheet.push({
            config: cfg.label,
            caseId: tc.id,
            category: tc.category,
            prompt: tc.prompt,
            rubric: tc.humanReviewRubric ?? "Evaluar exactitud, honestidad y naturalidad.",
            response: out.text,
            autoPass,
            humanScore: null,
            humanNotes: ""
          });
        } finally {
          await mem?.close?.();
        }
      }
      await unloadModel(endpoint, cfg.model);

      const passed = items.filter((i) => i.autoPass).length;
      const lats = items.map((i) => i.elapsedMs).sort((a, b) => a - b);
      const tps = items.map((i) => i.tokensPerSec).filter(Number.isFinite);
      resultsByConfig[cfg.label] = {
        model: cfg.model,
        numGpu: cfg.numGpu,
        profileId: cfg.profileId,
        passed,
        total: items.length,
        autoPct: Number(((passed / items.length) * 100).toFixed(1)),
        p50Ms: lats[Math.floor(lats.length / 2)] ?? 0,
        avgTokensPerSec: tps.length ? Number((tps.reduce((a, b) => a + b, 0) / tps.length).toFixed(2)) : null,
        items
      };
    }

    {
      const m = await openMemory(invDir, { seal: await prepareSyntheticProfile(invDir) });
      memShaAfter = createHash("sha256").update(JSON.stringify(m.exportAll())).digest("hex");
      await m.close();
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }

  return {
    executedAt: new Date().toISOString(),
    mode: "live_ollama_universal_heldout",
    heldoutCaseCount: selected.length,
    profiles: UNIVERSAL_HARDWARE_PROFILES.map((p) => ({ id: p.id, ramGb: p.ramGb, vramGb: p.vramGb, accelerator: p.accelerator })),
    memoryInvariance: { sha256Before: memShaBefore, sha256After: memShaAfter, preserved: memShaBefore === memShaAfter },
    resultsByConfig,
    humanReviewSheet
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const runLive = args.includes("--live-universal");
  const outDir = args.find((a) => a.startsWith("--out="))?.slice("--out=".length);

  const det = await runBank100Deterministic();
  let live = null;
  if (runLive) {
    live = await runUniversalHeldoutLive();
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  if (outDir) {
    await mkdir(outDir, { recursive: true });
    const detPath = path.join(outDir, `bank100-deterministic-${stamp}.json`);
    await writeFile(detPath, `${JSON.stringify(det, null, 2)}\n`, "utf8");
    let livePath = null;
    let reviewPath = null;
    if (live) {
      livePath = path.join(outDir, `universal-heldout-live-${stamp}.json`);
      reviewPath = path.join(outDir, `human-review-sheet-${stamp}.json`);
      await writeFile(livePath, `${JSON.stringify({ ...live, humanReviewSheet: undefined }, null, 2)}\n`, "utf8");
      await writeFile(reviewPath, `${JSON.stringify(live.humanReviewSheet, null, 2)}\n`, "utf8");
    }
    console.log(JSON.stringify({ ok: true, devPct: det.dev.pct, heldoutPct: det.heldout.pct, detPath, livePath, reviewPath }));
  } else {
    console.log(JSON.stringify({ dev: det.dev, heldout: det.heldout, silenceMetrics: det.silenceMetrics, live: live ? live.resultsByConfig : null }, null, 2));
  }
}
