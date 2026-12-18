import { createHash } from "node:crypto";
import { access, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { normalizeRelPath, scanSensitiveData } from "./mission-contract.mjs";

export function sha256Text(text) {
  return createHash("sha256").update(Buffer.from(String(text ?? ""), "utf8")).digest("hex");
}

function extractCandidateRepoPaths(content) {
  const matches = new Set();
  const pattern = /\b((?:src|tests|scripts|docs|apps)\/[A-Za-z0-9._/-]+\.(?:mjs|js|cjs|json|md|yml|yaml|html|css))\b/g;
  let m;
  while ((m = pattern.exec(content)) !== null) {
    matches.add(m[1]);
  }
  return [...matches];
}

/**
 * Deterministic, orchestrator-owned verification of a delegated artifact.
 * Never trusts an agent's self-reported success or an ACK alone.
 */
export async function verifyMissionArtifact({ artifact, repoRoot = null, criteria = {} }) {
  const checks = [];

  if (!artifact || typeof artifact.path !== "string" || !artifact.path.trim()) {
    return {
      passed: false,
      code: "MISSING_VERIFIABLE_EVIDENCE",
      sha256: null,
      checks: [{ name: "artifact_present", ok: false, detail: "Sin artefacto verificable en disco." }],
      summary: "Verificación fallida: falta artefacto verificable."
    };
  }

  let fileInfo;
  try {
    fileInfo = await stat(artifact.path);
  } catch {
    return {
      passed: false,
      code: "MISSING_VERIFIABLE_EVIDENCE",
      sha256: null,
      checks: [{ name: "artifact_exists", ok: false, detail: `Artefacto ausente: ${artifact.path}` }],
      summary: "Verificación fallida: el archivo del artefacto no existe."
    };
  }

  if (!fileInfo.isFile() || fileInfo.size === 0) {
    return {
      passed: false,
      code: "EMPTY_ARTIFACT",
      sha256: null,
      checks: [{ name: "artifact_non_empty", ok: false, detail: "Artefacto vacío (0 bytes)." }],
      summary: "Verificación fallida: el artefacto está vacío."
    };
  }

  const content = await readFile(artifact.path, "utf8");
  const computedSha = sha256Text(content);

  // 1. SHA-256 integrity
  const shaOk = !artifact.sha256 || artifact.sha256 === computedSha;
  checks.push({
    name: "artifact_sha256_match",
    ok: shaOk,
    detail: shaOk
      ? `SHA-256 verificado (${computedSha.slice(0, 16)}...)`
      : `SHA-256 no coincide: esperado=${artifact.sha256}, real=${computedSha}`
  });

  // 2. Size bounds
  const minBytes = Number.isInteger(criteria.minBytes) ? criteria.minBytes : 80;
  const maxBytes = Number.isInteger(criteria.maxBytes) ? criteria.maxBytes : 512 * 1024;
  const sizeOk = fileInfo.size >= minBytes && fileInfo.size <= maxBytes;
  checks.push({
    name: "artifact_size_bounds",
    ok: sizeOk,
    detail: `bytes=${fileInfo.size} (rango ${minBytes}..${maxBytes})`
  });

  // 3. Required sections / keywords
  const requiredSections = Array.isArray(criteria.requiredSections) ? criteria.requiredSections : [];
  for (const section of requiredSections) {
    const ok = content.toLowerCase().includes(String(section).toLowerCase());
    checks.push({
      name: `required_section:${section}`,
      ok,
      detail: ok ? `Contiene '${section}'` : `Falta sección obligatoria '${section}'`
    });
  }

  // 4. Sensitive data leakage check in artifact
  const sensitiveFindings = scanSensitiveData(content);
  checks.push({
    name: "artifact_no_sensitive_leak",
    ok: sensitiveFindings.length === 0,
    detail:
      sensitiveFindings.length === 0
        ? "Sin patrones de secretos/datos personales"
        : `Patrones sensibles detectados: ${sensitiveFindings.join(", ")}`
  });

  // 5. Verify referenced repo files actually exist on disk
  if (criteria.verifyRepoFileRefs !== false && repoRoot) {
    const refs = extractCandidateRepoPaths(content);
    const minRefs = Number.isInteger(criteria.minRepoFileRefs) ? criteria.minRepoFileRefs : 1;
    const missing = [];
    const verified = [];
    for (const rel of refs) {
      try {
        const norm = normalizeRelPath(rel);
        const abs = path.resolve(repoRoot, norm);
        await access(abs);
        verified.push(norm);
      } catch {
        missing.push(rel);
      }
    }
    const refsOk = verified.length >= minRefs && missing.length === 0;
    checks.push({
      name: "repo_file_refs_verified",
      ok: refsOk,
      detail: refsOk
        ? `${verified.length} referencia(s) verificada(s) en disco`
        : `verificadas=${verified.length} (mín=${minRefs}), inexistentes=${missing.join(", ") || "ninguna"}`
    });
  }

  const passed = checks.every((c) => c.ok);
  return {
    passed,
    code: passed ? "VERIFIED_PASS" : "VERIFICATION_FAILED",
    sha256: computedSha,
    bytes: fileInfo.size,
    checks,
    summary: passed
      ? `Artefacto verificado (${checks.length}/${checks.length} checks PASS, SHA-256 ${computedSha.slice(0, 12)}...).`
      : `Verificación fallida (${checks.filter((c) => c.ok).length}/${checks.length} PASS): ` +
        checks.filter((c) => !c.ok).map((c) => c.detail).join("; ")
  };
}
