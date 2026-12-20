import { realpath } from "node:fs/promises";
import path from "node:path";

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