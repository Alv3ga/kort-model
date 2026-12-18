import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importKort } from "./kort-runtime-resolver.mjs";

const { VISUAL_IDENTITY_PENDING } = await importKort("src/desktop-companion/constants.mjs");

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ORIGINAL_ASSETS_DIR = path.resolve(LIB_DIR, "../assets/kort-original");
const MANIFEST_PATH = path.join(ORIGINAL_ASSETS_DIR, "MANIFEST.json");

async function pathExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resuelve rutas del avatar original sin sustituir el personaje.
 * visualIdentityStatus permanece PENDING_HUMAN_APPROVAL; el adaptador solo enlaza archivos si existen.
 */
export async function resolveAvatarAssetBundle(options = {}) {
  const assetsRoot = options.assetsRoot ?? ORIGINAL_ASSETS_DIR;
  const manifestPath = path.join(assetsRoot, "MANIFEST.json");
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    return {
      tier: "provisional_fallback",
      visualIdentityStatus: VISUAL_IDENTITY_PENDING,
      avatarAssetTrace: [{ kind: "manifest_missing", path: manifestPath }],
      sprites: {},
      casita: null,
    };
  }

  const trace = [];
  const sprites = {};
  let present = 0;
  const required = manifest.required ?? [];

  for (const entry of required) {
    const full = path.join(assetsRoot, entry.path);
    const ok = await pathExists(full);
    if (ok) {
      present += 1;
      sprites[entry.id] = { fileUrl: `kort-asset://${entry.path}`, ...entry };
      trace.push({ kind: "original_present", id: entry.id, path: entry.path });
    } else {
      trace.push({ kind: "original_missing", id: entry.id, path: entry.path, fallback: "provisional_css" });
    }
  }

  let tier = "provisional_fallback";
  if (present === required.length && required.length > 0) tier = "original_complete";
  else if (present > 0) tier = "original_partial";

  const casitaPath = path.join(assetsRoot, "environment/casita.png");
  const casitaOk = await pathExists(casitaPath);

  return {
    tier,
    visualIdentityStatus: VISUAL_IDENTITY_PENDING,
    avatarAssetTrace: trace,
    sprites,
    casita: casitaOk ? { fileUrl: "kort-asset://environment/casita.png" } : null,
    manifestSchema: manifest.schema ?? "unknown",
  };
}

/** Mapeo estado motor → id de sprite original */
export function spriteIdForCompanionState(state) {
  switch (state) {
    case "aparicion":
      return "sprite_aparicion_sheet";
    case "reposo":
      return "sprite_reposo";
    case "escucha":
      return "sprite_escucha";
    case "pensamiento":
      return "sprite_pensamiento";
    case "ejecucion":
      return "sprite_ejecucion";
    case "respuesta":
      return "sprite_respuesta";
    case "curiosidad":
      return "sprite_curiosidad";
    case "recepcion_documento":
      return "sprite_documento";
    case "regreso":
      return "sprite_retirada_sheet";
    case "conversacion":
    case "notificacion":
      return "sprite_respuesta";
    default:
      return "sprite_reposo";
  }
}