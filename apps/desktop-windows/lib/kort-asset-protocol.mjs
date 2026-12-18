import { realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ORIGINAL_ASSETS_DIR } from "./avatar-assets.mjs";

const SCHEME = "kort-asset";

/**
 * Parsea URL kort-asset://… → ruta relativa dentro del manifiesto (p. ej. sprites/reposo.png).
 * @param {string} rawUrl
 */
export function parseKortAssetUrl(rawUrl) {
  const url = new URL(rawUrl);
  if (url.protocol !== `${SCHEME}:`) {
    throw new Error(`protocolo_no_soportado:${url.protocol}`);
  }
  const host = url.hostname ?? "";
  const pathname = decodeURIComponent(url.pathname ?? "");
  let rel;
  if (host) {
    rel = path.posix.join(host, pathname.replace(/^\//, ""));
  } else {
    rel = pathname.replace(/^\//, "");
  }
  if (!rel || rel.includes("\0")) {
    throw new Error("ruta_vacia");
  }
  return rel.replace(/\\/g, "/");
}

/**
 * Resuelve ruta relativa a archivo bajo ORIGINAL_ASSETS_DIR (fail-closed).
 * @param {string} relativePath
 * @param {{ assetsRoot?: string }} [options]
 */
export async function resolveKortAssetFile(relativePath, options = {}) {
  const assetsRoot = path.resolve(options.assetsRoot ?? ORIGINAL_ASSETS_DIR);
  const normalized = String(relativePath ?? "").replace(/\\/g, "/");
  if (!normalized || normalized.includes("..") || path.isAbsolute(normalized)) {
    throw new Error("path_traversal_rejected");
  }
  const joined = path.resolve(assetsRoot, normalized);
  const rootWithSep = assetsRoot.endsWith(path.sep) ? assetsRoot : `${assetsRoot}${path.sep}`;
  if (!joined.startsWith(rootWithSep) && joined !== assetsRoot) {
    throw new Error("path_traversal_rejected");
  }
  let realFile;
  try {
    realFile = await realpath(joined);
  } catch {
    throw new Error("asset_not_found");
  }
  const realRoot = await realpath(assetsRoot);
  const realRootSep = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  if (!realFile.startsWith(realRootSep) && realFile !== realRoot) {
    throw new Error("path_traversal_rejected");
  }
  return realFile;
}

/**
 * Convierte URL del protocolo en file URL para Electron/net.fetch.
 * @param {string} requestUrl
 */
export async function kortAssetRequestToFileUrl(requestUrl) {
  const rel = parseKortAssetUrl(requestUrl);
  const abs = await resolveKortAssetFile(rel);
  return pathToFileURL(abs).href;
}

export const KORT_ASSET_SCHEME = SCHEME;