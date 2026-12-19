import { access, realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ORIGINAL_ASSETS_DIR } from "./avatar-assets.mjs";

const SCHEME = "kort-asset";

function normalizeRelPath(relativePath) {
  return String(relativePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
}

function isInsideRoot(root, candidate) {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  if (process.platform === "win32") {
    const rootKey = resolvedRoot.toLowerCase();
    const candidateKey = resolvedCandidate.toLowerCase();
    const sep = path.sep;
    return candidateKey === rootKey || candidateKey.startsWith(rootKey.endsWith(sep) ? rootKey : `${rootKey}${sep}`);
  }
  const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(rootWithSep);
}

/**
 * Parsea URL kort-asset://… → ruta relativa dentro del manifiesto (p. ej. sprites/reposo.png).
 * Acepta kort-asset://sprites/reposo.png y kort-asset://motion/reposo.png.
 * @param {string} rawUrl
 */
export function parseKortAssetUrl(rawUrl) {
  const url = new URL(rawUrl);
  if (url.protocol !== `${SCHEME}:`) {
    throw new Error(`protocolo_no_soportado:${url.protocol}`);
  }
  const host = url.hostname ?? "";
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname ?? "");
  } catch {
    throw new Error("ruta_invalida");
  }
  let rel;
  if (host) {
    rel = path.posix.join(host, pathname.replace(/^\//, ""));
  } else {
    rel = pathname.replace(/^\//, "");
  }
  rel = normalizeRelPath(rel);
  if (!rel || rel.includes("\0")) {
    throw new Error("ruta_vacia");
  }
  return rel;
}

/**
 * Resuelve ruta relativa a archivo bajo ORIGINAL_ASSETS_DIR (fail-closed).
 * En Windows compara prefijos sin distinguir mayúsculas y acepta separadores `\`.
 * Si `realpath` falla (p. ej. asar empaquetado), usa `access` sobre la ruta confinada.
 * @param {string} relativePath
 * @param {{ assetsRoot?: string }} [options]
 */
export async function resolveKortAssetFile(relativePath, options = {}) {
  const assetsRoot = path.resolve(options.assetsRoot ?? ORIGINAL_ASSETS_DIR);
  const raw = String(relativePath ?? "");
  if (raw.startsWith("\\\\") || raw.startsWith("//") || /^[a-zA-Z]:/.test(raw)) {
    throw new Error("path_traversal_rejected");
  }
  const normalized = normalizeRelPath(relativePath);
  if (
    !normalized ||
    normalized.includes("..") ||
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    throw new Error("path_traversal_rejected");
  }
  const joined = path.resolve(assetsRoot, ...normalized.split("/"));
  if (!isInsideRoot(assetsRoot, joined)) {
    throw new Error("path_traversal_rejected");
  }
  let realFile;
  try {
    realFile = await realpath(joined);
  } catch {
    try {
      await access(joined);
      realFile = joined;
    } catch {
      throw new Error("asset_not_found");
    }
  }
  let realRoot;
  try {
    realRoot = await realpath(assetsRoot);
  } catch {
    realRoot = assetsRoot;
  }
  if (!isInsideRoot(realRoot, realFile) && !isInsideRoot(assetsRoot, realFile)) {
    throw new Error("path_traversal_rejected");
  }
  return realFile;
}

/**
 * Convierte URL del protocolo en file URL para Electron/net.fetch.
 * `pathToFileURL` emite siempre `/` aunque el disco Windows use `\`.
 * @param {string} requestUrl
 */
export async function kortAssetRequestToFileUrl(requestUrl) {
  const rel = parseKortAssetUrl(requestUrl);
  const abs = await resolveKortAssetFile(rel);
  return pathToFileURL(abs).href;
}

export const KORT_ASSET_SCHEME = SCHEME;
