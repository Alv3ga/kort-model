import { realpath } from "node:fs/promises";
import path from "node:path";

export function indexPathKey(filePath) {
  const normalized = path.resolve(String(filePath ?? "")).replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function pathIsUnderPrefix(filePath, prefix) {
  const file = indexPathKey(filePath);
  const root = indexPathKey(prefix);
  return file === root || file.startsWith(root.endsWith("/") ? root : `${root}/`);
}

export async function canonicalExistingPath(filePath) {
  const resolved = path.resolve(String(filePath ?? ""));
  try {
    return await realpath(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Resuelve rutas autorizadas (allowlist explícita del usuario).
 * Fail-closed ante path traversal y symlinks que escapan de las raíces.
 */
export async function resolveAllowlistedPath(userPath, authorizedRoots) {
  if (typeof userPath !== "string" || !userPath.trim()) {
    throw new Error("Ruta no válida (fail-closed)");
  }
  if (!Array.isArray(authorizedRoots) || authorizedRoots.length === 0) {
    throw new Error("Allowlist de ingesta vacía (fail-closed)");
  }
  const roots = [];
  for (const root of authorizedRoots) {
    const abs = path.resolve(String(root));
    roots.push(abs);
  }
  const candidate = path.resolve(userPath);
  const real = await realpath(candidate).catch(() => {
    throw new Error("Ruta inaccesible o inexistente (fail-closed)");
  });
  for (const root of roots) {
    const realRoot = await realpath(root).catch(() => root);
    const rel = path.relative(realRoot, real);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      return { absolute: real, root: realRoot };
    }
  }
  throw new Error("Ruta fuera de allowlist (fail-closed)");
}

export const RAG_ALLOWED_EXTENSIONS = Object.freeze([
  ".txt",
  ".md",
  ".pdf",
  ".docx",
  ".xlsx",
  ".csv",
  ".json",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".py",
  ".html",
  ".css",
  ".yml",
  ".yaml"
]);

export function isOcrImagePathSafe(filePath) {
  return /\.(png|jpe?g|webp|tiff?)$/i.test(String(filePath ?? ""));
}

export function assertSafeExtension(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!RAG_ALLOWED_EXTENSIONS.includes(ext)) {
    throw new Error(`Extensión no permitida para RAG local: ${ext || "(sin extensión)"}`);
  }
  return ext;
}