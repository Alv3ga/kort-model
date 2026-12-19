import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startMockOllama, MOCK_MODEL } from "../lab/evaluacion-v1/lib/mock-ollama.mjs";
import { executeRun } from "../lab/evaluacion-v1/lib/runner.mjs";

export const FAKE_SHA = "0123456789abcdef0123456789abcdef01234567";
// Lets the scorer's acceptance path be exercised; still a loopback mock, never a physical run.
export const ACCEPTANCE_FIXTURE_VERSION = "0.0.0-acceptance-fixture";

export function fakeExec(command, args) {
  if (command === "git" && args[0] === "rev-parse" && args[1] === "HEAD") return FAKE_SHA + "\n";
  if (command === "git" && args[1] === "--abbrev-ref") return "test-branch\n";
  if (command === "git" && args[0] === "status") return "";
  throw new Error(`${command} no disponible en el test`);
}

export async function tempDir(t, prefix = "kort-lab-") {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export async function mockRun(t, { behavior, version, model = MOCK_MODEL, kinds, timeoutMs, runsDir, rawPath, think, numPredict, numCtx, thinkingByDefault } = {}) {
  const mock = await startMockOllama({ models: [model], behavior, version, thinkingByDefault });
  t.after(() => mock.close());
  const dir = runsDir ?? (await tempDir(t));
  const result = await executeRun({
    model,
    kinds,
    endpoint: mock.url,
    timeoutMs,
    think,
    numPredict,
    numCtx,
    runsDir: dir,
    rawPath,
    exec: fakeExec
  });
  return { ...result, mock, runsDir: dir };
}

// Deterministic stand-in for the human reviewer, used only to test arithmetic.
export function reviewAll(review, decide = () => ({ score: 1, linguisticScore: 1 })) {
  return {
    ...review,
    results: review.results.map(r => {
      if (r.status === "error") return r;
      const decision = decide(r);
      return {
        ...r,
        status: "reviewed",
        score: decision.score,
        linguisticScore: decision.linguisticScore,
        reviewEvidence: decision.evidence ?? `Revisión sintética de test para ${r.id}`
      };
    })
  };
}
