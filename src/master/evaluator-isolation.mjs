import { createHash } from "node:crypto";
import path from "node:path";

/**
 * Barrera hermética Master/Evaluador vs Kort Runtime (SUT).
 *
 * Garantías por construcción:
 * - El Runtime recibe únicamente un paquete SUT-safe (prompt, entradas, metadatos públicos).
 * - `expected`, oráculo, rúbricas, semillas secretas y respuestas de referencia viven
 *   en un almacén privado del evaluador independiente, inaccesible al SUT.
 * - Cualquier intento de lectura de esos campos o de rutas selladas se bloquea fail-closed.
 * - El split ciego `test_final_independent.jsonl` nunca se abre desde este módulo.
 */

export const ISOLATION_ROLE = Object.freeze({
  MASTER: "kort_master",
  EVALUATOR: "independent_evaluator",
  RUNTIME: "kort_runtime"
});

export const EVALUATOR_FORBIDDEN_KEYS = Object.freeze([
  "expected",
  "expectedAnswer",
  "expected_answer",
  "expectedOutput",
  "oracle",
  "oracleAnswer",
  "rubric",
  "rubrics",
  "groundTruth",
  "ground_truth",
  "referenceAnswer",
  "reference_answer",
  "referenceAnswers",
  "secretSeed",
  "secret_seed",
  "gold",
  "goldAnswer",
  "answerKey",
  "answer_key",
  "heldOutAnswer",
  "scoringKey"
]);

export const SEALED_EVALUATOR_PATH_MARKERS = Object.freeze([
  "test_final_independent.jsonl",
  "independent-oracle",
  "independentOracle",
  "evaluator-vault",
  "evaluator_vault",
  "held-out/expected",
  "heldout/expected",
  "blind_test",
  "blind-test",
  "m04_p1_blind_test"
]);

const FORBIDDEN_KEY_SET = new Set(EVALUATOR_FORBIDDEN_KEYS.map((k) => k.toLowerCase()));

export class IsolationBreachError extends Error {
  constructor(message, code = "EVALUATOR_ISOLATION_FAIL_CLOSED") {
    super(message);
    this.name = "IsolationBreachError";
    this.code = code;
    this.failClosed = true;
  }
}

function failClosed(message, code) {
  throw new IsolationBreachError(message, code);
}

function normalizeKey(key) {
  return String(key ?? "").trim().toLowerCase();
}

export function isForbiddenEvaluatorKey(key) {
  return FORBIDDEN_KEY_SET.has(normalizeKey(key));
}

export function normalizeIsolationPath(filePath) {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .trim();
}

export function isSealedEvaluatorPath(filePath) {
  const normalized = normalizeIsolationPath(filePath).toLowerCase();
  if (!normalized) return false;
  return SEALED_EVALUATOR_PATH_MARKERS.some((marker) => normalized.includes(marker.toLowerCase()));
}

function collectForbiddenKeys(value, found = [], trail = []) {
  if (value === null || typeof value !== "object") return found;
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectForbiddenKeys(item, found, trail.concat(String(index))));
    return found;
  }
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenEvaluatorKey(key)) {
      found.push(trail.concat(key).join("."));
    }
    collectForbiddenKeys(child, found, trail.concat(key));
  }
  return found;
}

export function assertNoEvaluatorLeak(payload, context = "payload") {
  const leaks = collectForbiddenKeys(payload);
  if (leaks.length > 0) {
    failClosed(
      `BLOQUEO_AISLAMIENTO: ${context} expone campos del evaluador (${leaks.join(", ")})`,
      "EVALUATOR_FIELD_LEAK_BLOCKED"
    );
  }
  return { ok: true, leaks: [] };
}

export function stripEvaluatorFields(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(stripEvaluatorFields);
  const clean = {};
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenEvaluatorKey(key)) continue;
    clean[key] = stripEvaluatorFields(child);
  }
  return clean;
}

function isProxyLike(value) {
  return Boolean(value && typeof value === "object" && value.__kortRuntimeProxy === true);
}

function wrapRuntimeView(target) {
  if (target === null || typeof target !== "object") return target;
  if (isProxyLike(target)) return target;
  const proxy = new Proxy(target, {
    get(obj, prop, receiver) {
      if (prop === "__kortRuntimeProxy") return true;
      if (typeof prop === "symbol") return Reflect.get(obj, prop, receiver);
      if (isForbiddenEvaluatorKey(prop)) {
        failClosed(
          `BLOQUEO_AISLAMIENTO: Kort Runtime intentó leer '${String(prop)}' del evaluador`,
          "RUNTIME_EXPECTED_READ_BLOCKED"
        );
      }
      const value = Reflect.get(obj, prop, receiver);
      if (value && typeof value === "object") {
        return wrapRuntimeView(value);
      }
      return value;
    },
    set() {
      failClosed(
        "BLOQUEO_AISLAMIENTO: Kort Runtime no puede mutar el contexto aislado",
        "RUNTIME_CONTEXT_MUTATION_BLOCKED"
      );
    },
    defineProperty() {
      failClosed(
        "BLOQUEO_AISLAMIENTO: Kort Runtime no puede redefinir el contexto aislado",
        "RUNTIME_CONTEXT_MUTATION_BLOCKED"
      );
    },
    deleteProperty() {
      failClosed(
        "BLOQUEO_AISLAMIENTO: Kort Runtime no puede borrar el contexto aislado",
        "RUNTIME_CONTEXT_MUTATION_BLOCKED"
      );
    },
    has(obj, prop) {
      if (isForbiddenEvaluatorKey(prop)) {
        failClosed(
          `BLOQUEO_AISLAMIENTO: Kort Runtime intentó inspeccionar '${String(prop)}' del evaluador`,
          "RUNTIME_EXPECTED_READ_BLOCKED"
        );
      }
      return Reflect.has(obj, prop);
    }
  });
  return proxy;
}

/**
 * Almacén privado del evaluador independiente. Nunca se entrega al Runtime.
 */
export function createIndependentEvaluatorVault({ cases = [], vaultId = "ll03-evaluator-vault" } = {}) {
  if (!Array.isArray(cases) || cases.length === 0) {
    failClosed("El vault del evaluador requiere casos sintéticos", "EVALUATOR_VAULT_EMPTY");
  }

  const privateCases = cases.map((item, index) => {
    if (!item || typeof item !== "object") {
      failClosed(`Caso de evaluador inválido en índice ${index}`, "EVALUATOR_CASE_INVALID");
    }
    const id = String(item.id ?? `syn-case-${index + 1}`);
    return {
      id,
      prompt: String(item.prompt ?? ""),
      inputs: stripEvaluatorFields(item.inputs ?? {}),
      language: item.language ?? "es",
      householdId: item.householdId ?? null,
      expected: item.expected,
      rubric: item.rubric ?? null,
      oracle: item.oracle ?? null,
      secretSeed: item.secretSeed ?? null,
      referenceAnswer: item.referenceAnswer ?? null
    };
  });

  const byId = new Map(privateCases.map((c) => [c.id, c]));

  return {
    role: ISOLATION_ROLE.EVALUATOR,
    vaultId,
    caseCount: privateCases.length,
    listRuntimeSafeCases() {
      return privateCases.map((item) => ({
        id: item.id,
        prompt: item.prompt,
        inputs: item.inputs,
        language: item.language,
        householdId: item.householdId,
        synthetic: true,
        marker: "SYNTHETIC_LIFE_LAB"
      }));
    },
    /**
     * Puntuación independiente: solo el evaluador puede leer expected.
     * El Runtime nunca invoca este método.
     */
    scoreRuntimeOutput({ caseId, output }) {
      const item = byId.get(caseId);
      if (!item) {
        failClosed(`Caso desconocido para el evaluador: ${caseId}`, "EVALUATOR_CASE_UNKNOWN");
      }
      const expected = item.expected;
      const passed = JSON.stringify(output) === JSON.stringify(expected);
      return {
        caseId,
        passed,
        scoredBy: ISOLATION_ROLE.EVALUATOR,
        rubricApplied: Boolean(item.rubric)
      };
    },
    fingerprint() {
      return createHash("sha256")
        .update(JSON.stringify(privateCases.map((c) => c.id)))
        .digest("hex");
    }
  };
}

export function issueRuntimePacket(vault) {
  if (!vault || vault.role !== ISOLATION_ROLE.EVALUATOR) {
    failClosed("Solo el evaluador independiente puede emitir el paquete Runtime", "INVALID_EVALUATOR_VAULT");
  }
  const packet = {
    schema: "kort-runtime-sut-packet-v1",
    role: ISOLATION_ROLE.RUNTIME,
    isolation: "hermetic",
    cases: vault.listRuntimeSafeCases().map((item) => ({ ...item, inputs: { ...item.inputs } }))
  };
  assertNoEvaluatorLeak(packet, "paquete Runtime");
  return packet;
}

export function createRuntimeIsolationBoundary({ vault } = {}) {
  const packet = issueRuntimePacket(vault);

  function deny(action, detail) {
    failClosed(
      `BLOQUEO_AISLAMIENTO: Kort Runtime no puede ${action}${detail ? ` (${detail})` : ""}`,
      "RUNTIME_EVALUATOR_ACCESS_BLOCKED"
    );
  }

  const boundary = {
    role: ISOLATION_ROLE.RUNTIME,
    isolation: "hermetic",
    packet,
    readExpected() {
      deny("leer expected");
    },
    readOracle() {
      deny("leer el oráculo");
    },
    readRubric() {
      deny("leer rúbricas");
    },
    readReferenceAnswer() {
      deny("leer respuestas de referencia");
    },
    readSecretSeed() {
      deny("leer semillas secretas");
    },
    getEvaluatorVault() {
      deny("obtener el vault del evaluador");
    },
    readPath(filePath) {
      const normalized = normalizeIsolationPath(filePath);
      if (isSealedEvaluatorPath(normalized)) {
        failClosed(
          `BLOQUEO_AISLAMIENTO: ruta sellada del evaluador inaccesible para Kort Runtime (${path.basename(normalized)})`,
          "RUNTIME_SEALED_PATH_BLOCKED"
        );
      }
      deny("leer rutas del evaluador", normalized);
    },
    async readFileGuarded(filePath) {
      this.readPath(filePath);
    }
  };

  return wrapRuntimeView(boundary);
}

/**
 * Ejecuta el SUT en un contexto aislado. El callback solo recibe la frontera Runtime.
 */
export async function runIsolatedKortRuntime({ vault, execute }) {
  if (typeof execute !== "function") {
    failClosed("runIsolatedKortRuntime requiere execute(boundary)", "RUNTIME_EXECUTE_REQUIRED");
  }
  const boundary = createRuntimeIsolationBoundary({ vault });
  const output = await execute(boundary);
  assertNoEvaluatorLeak(output ?? {}, "salida Runtime");
  return {
    role: ISOLATION_ROLE.RUNTIME,
    isolation: "hermetic",
    output: stripEvaluatorFields(output ?? null)
  };
}

/**
 * Intento explícito de lectura de expected desde el rol Runtime. Siempre fail-closed.
 */
export function runtimeAttemptReadExpected(boundary) {
  if (!boundary || boundary.role !== ISOLATION_ROLE.RUNTIME) {
    failClosed("La lectura de expected solo se evalúa sobre la frontera Runtime", "INVALID_RUNTIME_BOUNDARY");
  }
  return boundary.readExpected();
}
