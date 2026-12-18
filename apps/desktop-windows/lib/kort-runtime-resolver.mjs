import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEV_ROOT = path.resolve(LIB_DIR, "../../..");

/** @type {string | null} */
let runtimeRoot = null;

export function setKortRuntimeRoot(absPath) {
  runtimeRoot = path.resolve(absPath);
}

export function getKortRuntimeRoot() {
  if (process.env.KORT_RUNTIME_ROOT) {
    return path.resolve(process.env.KORT_RUNTIME_ROOT);
  }
  return runtimeRoot ?? DEV_ROOT;
}

export function resolveKortModulePath(relativePath) {
  const rel = relativePath.replace(/^\/+/, "");
  return path.join(getKortRuntimeRoot(), rel);
}

export function kortModuleUrl(relativePath) {
  return pathToFileURL(resolveKortModulePath(relativePath)).href;
}

export async function importKort(relativePath) {
  return import(kortModuleUrl(relativePath));
}

/**
 * Debe invocarse antes de cargar módulos que importan el núcleo vía importKort (p. ej. main-app).
 * @param {import("electron").App} electronApp
 */
export function initKortRuntimeForElectron(electronApp) {
  if (electronApp?.isPackaged) {
    setKortRuntimeRoot(path.join(process.resourcesPath, "kort-runtime"));
    return;
  }
  setKortRuntimeRoot(DEV_ROOT);
}