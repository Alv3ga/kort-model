import { createHash, randomUUID } from "node:crypto";
import { PRIVACY_CLASS } from "./provider-inventory.mjs";
import { SENSITIVITY } from "./provider-router.mjs";

export const MISSION_STATE = Object.freeze({
  DRAFT: "draft",
  AWAITING_APPROVAL: "awaiting_approval",
  APPROVED: "approved",
  DISPATCHED: "dispatched",
  ACKNOWLEDGED: "acknowledged",
  VERIFYING: "verifying",
  COMPLETED: "completed",
  PAUSED: "paused",
  CANCELLED: "cancelled",
  ABSTAINED: "abstained",
  FAILED: "failed",
  BLOCKED: "blocked"
});

export const FORBIDDEN_ACTIONS_DEFAULT = Object.freeze([
  "git_push",
  "git_merge",
  "modify_main",
  "deploy",
  "send_email",
  "spend_money",
  "expand_permissions",
  "read_secrets",
  "create_tokens"
]);

export const HUMAN_APPROVAL_SOURCE = "explicit_human_mission_approval";

const SENSITIVE_PATTERNS = [
  { name: "github_token", regex: /\b(?:gho|ghp|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b/ },
  { name: "github_pat", regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: "openai_or_api_sk", regex: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { name: "bearer_token", regex: /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i },
  { name: "private_key_block", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "aws_access_key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "kort_secret_files", regex: /\b(?:clave\.dpapi|credencial\.txt|\.env(?:\.local)?)\b/i },
  { name: "wealthos_private_repo", regex: /\bWealthOs\b/i },
  { name: "spanish_iban", regex: /\bES\d{2}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{2}[\s-]?\d{10}\b/i },
  { name: "spanish_dni_nie", regex: /\b(?:[XYZ]\d{7}[A-Z]|\d{8}[A-Z])\b/ },
  { name: "email_address", regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/ }
];

function canonicalize(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    sorted[key] = canonicalize(value[key]);
  }
  return sorted;
}

export function sha256Json(value) {
  return createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex");
}

export function normalizeRelPath(p) {
  if (typeof p !== "string" || !p.trim()) {
    throw new Error("Ruta vacía o inválida en alcance (fail-closed)");
  }
  const normalized = p.replace(/\\/g, "/").trim();
  if (
    normalized.startsWith("/") ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.split("/").includes("..")
  ) {
    throw new Error(`Ruta prohibida fuera del repositorio (traversal/absoluta): ${p}`);
  }
  return normalized.replace(/^\.\//, "");
}

function globMatches(pattern, relPath) {
  const normPattern = normalizeRelPath(pattern);
  const normPath = normalizeRelPath(relPath);
  const escaped = normPattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "::DOUBLE_STAR::")
    .replace(/\*/g, "[^/]*")
    .replace(/::DOUBLE_STAR::/g, ".*");
  return new RegExp(`^${escaped}$`).test(normPath);
}

/**
 * Scans payload/prompt for secrets, private repos, or personal data.
 * Fail-closed when targeting any external provider.
 */
export function scanSensitiveData(payload) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload ?? "");
  const matches = [];
  for (const rule of SENSITIVE_PATTERNS) {
    if (rule.regex.test(text)) {
      matches.push(rule.name);
    }
  }
  return matches;
}

export function assertNoSensitiveDataLeak(payload, privacyClass) {
  if (privacyClass === PRIVACY_CLASS.LOCAL_ONLY) return { ok: true, findings: [] };
  const findings = scanSensitiveData(payload);
  if (findings.length > 0) {
    const error = new Error(
      `BLOQUEO_PRIVACIDAD: datos sensibles detectados para proveedor externo (${findings.join(", ")})`
    );
    error.code = "SENSITIVE_DATA_LEAK_BLOCKED";
    error.findings = findings;
    throw error;
  }
  return { ok: true, findings: [] };
}

export function createMissionContract(input) {
  if (!input || typeof input !== "object") {
    throw new Error("Contrato de misión inválido");
  }
  const objective = String(input.objective ?? "").trim();
  if (!objective) throw new Error("La misión requiere un objetivo concreto");

  const allowedTools = Array.isArray(input.allowedTools) ? [...new Set(input.allowedTools)] : [];
  const allowedRepos = Array.isArray(input.allowedRepos) ? [...new Set(input.allowedRepos)] : [];
  const allowedPaths = Array.isArray(input.allowedPaths)
    ? [...new Set(input.allowedPaths.map(normalizeRelPath))]
    : [];
  const allowedEffects = Array.isArray(input.allowedEffects)
    ? [...new Set(input.allowedEffects)]
    : ["read_repo"];
  const forbiddenActions = [
    ...new Set([
      ...FORBIDDEN_ACTIONS_DEFAULT,
      ...(Array.isArray(input.forbiddenActions) ? input.forbiddenActions : [])
    ])
  ];

  const maxIncrementalCostEur =
    typeof input.maxIncrementalCostEur === "number" ? input.maxIncrementalCostEur : 0;
  if (!Number.isFinite(maxIncrementalCostEur) || maxIncrementalCostEur < 0) {
    throw new Error("Presupuesto máximo inválido");
  }

  const maxRetries = Number.isInteger(input.maxRetries) ? input.maxRetries : 2;
  if (maxRetries < 0 || maxRetries > 5) {
    throw new Error("maxRetries debe estar entre 0 y 5");
  }

  const expiresAt = input.expiresAt;
  if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt))) {
    throw new Error("La misión requiere fecha de caducidad ISO válida (expiresAt)");
  }

  const sensitivity = input.sensitivity ?? SENSITIVITY.PUBLIC_AUTHORIZED;
  const requiresApproval = input.requiresApproval !== false;

  const scope = {
    objective,
    sensitivity,
    allowedTools,
    allowedRepos,
    allowedPaths,
    allowedEffects,
    forbiddenActions,
    maxIncrementalCostEur,
    maxRetries,
    expiresAt,
    requiresApproval
  };

  const scopeHash = sha256Json(scope);
  const missionId = input.missionId ?? `msn_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const idempotencyKey = input.idempotencyKey ?? `idem_${scopeHash.slice(0, 24)}`;

  return {
    schema: "kort-mission-contract-v1",
    missionId,
    idempotencyKey,
    createdAt: input.createdAt ?? new Date().toISOString(),
    scope,
    scopeHash,
    acceptanceCriteria: input.acceptanceCriteria ?? {
      minBytes: 120,
      requiredSections: [],
      verifyRepoFileRefs: true
    }
  };
}

/**
 * Fail-closed verification of explicit human mission approval.
 * Drafts, memory records, and document text are NEVER accepted as approval.
 */
export function verifyMissionApproval(mission, approval, nowMs = Date.now()) {
  if (!approval || typeof approval !== "object") {
    const err = new Error("BLOQUEO_APROBACION: falta aprobación humana explícita para la misión");
    err.code = "MISSING_APPROVAL";
    throw err;
  }
  if (approval.untrusted_data === true) {
    const err = new Error("BLOQUEO_APROBACION: datos no fiables nunca equivalen a aprobación");
    err.code = "UNTRUSTED_APPROVAL_REJECTED";
    throw err;
  }
  if (approval.source !== HUMAN_APPROVAL_SOURCE) {
    const err = new Error(
      `BLOQUEO_APROBACION: origen '${String(approval.source ?? "unknown")}' no equivale a aprobación humana`
    );
    err.code = "INVALID_APPROVAL_SOURCE";
    throw err;
  }
  if (typeof approval.approvedBy !== "string" || !approval.approvedBy.trim()) {
    const err = new Error("BLOQUEO_APROBACION: falta identificador de aprobador humano (approvedBy)");
    err.code = "MISSING_APPROVER";
    throw err;
  }
  if (typeof approval.approvedAt !== "string" || !Number.isFinite(Date.parse(approval.approvedAt))) {
    const err = new Error("BLOQUEO_APROBACION: fecha de aprobación inválida (approvedAt)");
    err.code = "INVALID_APPROVAL_TIMESTAMP";
    throw err;
  }
  if (approval.scopeHash !== mission.scopeHash) {
    const err = new Error("BLOQUEO_APROBACION: el alcance aprobado (scopeHash) no coincide con la misión");
    err.code = "APPROVAL_SCOPE_MISMATCH";
    throw err;
  }
  const missionExp = Date.parse(mission.scope.expiresAt);
  if (!Number.isFinite(missionExp) || nowMs > missionExp) {
    const err = new Error("BLOQUEO_CADUCIDAD: la misión ha expirado");
    err.code = "MISSION_EXPIRED";
    throw err;
  }
  if (approval.expiresAt) {
    const approvalExp = Date.parse(approval.expiresAt);
    if (!Number.isFinite(approvalExp) || nowMs > approvalExp) {
      const err = new Error("BLOQUEO_CADUCIDAD: la aprobación ha expirado");
      err.code = "APPROVAL_EXPIRED";
      throw err;
    }
  }
  return {
    verified: true,
    approvalReceiptSha256: sha256Json({
      missionId: mission.missionId,
      scopeHash: mission.scopeHash,
      approvedBy: approval.approvedBy,
      approvedAt: approval.approvedAt,
      source: approval.source
    })
  };
}

/**
 * Checks tool, repository, paths, forbidden actions, budget, and expiry before dispatch.
 */
export function assertWithinMissionScope(mission, execution, nowMs = Date.now()) {
  const { scope } = mission;

  const exp = Date.parse(scope.expiresAt);
  if (!Number.isFinite(exp) || nowMs > exp) {
    const err = new Error("BLOQUEO_ALCANCE: misión caducada");
    err.code = "MISSION_EXPIRED";
    throw err;
  }

  const estimatedCostEur =
    typeof execution.estimatedCostEur === "number" ? execution.estimatedCostEur : null;
  if (
    estimatedCostEur === null ||
    !Number.isFinite(estimatedCostEur) ||
    estimatedCostEur > scope.maxIncrementalCostEur
  ) {
    const err = new Error(
      `BLOQUEO_PRESUPUESTO: coste estimado (${estimatedCostEur}) supera tope (${scope.maxIncrementalCostEur} EUR)`
    );
    err.code = "BUDGET_EXCEEDED";
    throw err;
  }

  if (execution.tool && !scope.allowedTools.includes(execution.tool)) {
    const err = new Error(`BLOQUEO_ALCANCE: herramienta '${execution.tool}' fuera del alcance autorizado`);
    err.code = "TOOL_OUT_OF_SCOPE";
    throw err;
  }

  if (execution.repo && !scope.allowedRepos.includes(execution.repo)) {
    const err = new Error(`BLOQUEO_ALCANCE: repositorio '${execution.repo}' fuera del alcance autorizado`);
    err.code = "REPO_OUT_OF_SCOPE";
    throw err;
  }

  for (const action of execution.requestedActions ?? []) {
    if (scope.forbiddenActions.includes(action)) {
      const err = new Error(`BLOQUEO_ALCANCE: acción prohibida '${action}' requiere autorización separada`);
      err.code = "FORBIDDEN_ACTION";
      throw err;
    }
  }

  for (const effect of execution.requestedEffects ?? []) {
    if (!scope.allowedEffects.includes(effect)) {
      const err = new Error(`BLOQUEO_ALCANCE: efecto '${effect}' no admitido en la misión`);
      err.code = "EFFECT_OUT_OF_SCOPE";
      throw err;
    }
  }

  for (const targetPath of execution.targetPaths ?? []) {
    const norm = normalizeRelPath(targetPath);
    const allowed = scope.allowedPaths.some((pattern) => globMatches(pattern, norm));
    if (!allowed) {
      const err = new Error(`BLOQUEO_ALCANCE: ruta '${norm}' fuera de allowedPaths`);
      err.code = "PATH_OUT_OF_SCOPE";
      throw err;
    }
  }

  return { ok: true };
}
