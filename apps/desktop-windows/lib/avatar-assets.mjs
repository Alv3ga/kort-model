import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importKort } from "./kort-runtime-resolver.mjs";

const { VISUAL_IDENTITY_PENDING } = await importKort("src/desktop-companion/constants.mjs");

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ORIGINAL_ASSETS_DIR = path.resolve(LIB_DIR, "../assets/kort-original");
export const COMPANION_V1_DIR = path.resolve(LIB_DIR, "../assets/companion-v1");

/** Rutas relativas desde `renderer/index.html` hacia SVG propios (sin copyright). */
export const COMPANION_V1_RENDERER_PATHS = Object.freeze({
  casita: "../assets/companion-v1/casita.svg",
  sprite_reposo: "../assets/companion-v1/avatar-reposo.svg",
  sprite_escucha: "../assets/companion-v1/avatar-escucha.svg",
  sprite_pensamiento: "../assets/companion-v1/avatar-pensamiento.svg",
  sprite_ejecucion: "../assets/companion-v1/avatar-pensamiento.svg",
  sprite_respuesta: "../assets/companion-v1/avatar-conversacion.svg",
  sprite_curiosidad: "../assets/companion-v1/avatar-conversacion.svg",
  sprite_documento: "../assets/companion-v1/avatar-conversacion.svg",
  sprite_aparicion_sheet: "../assets/companion-v1/avatar-aparicion.svg",
  sprite_retirada_sheet: "../assets/companion-v1/avatar-regreso.svg",
  sprite_notificacion: "../assets/companion-v1/avatar-notificacion.svg",
  sprite_conversacion: "../assets/companion-v1/avatar-conversacion.svg",
});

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
 * Paquete visual interino v1 (SVG) — identidad final sigue pendiente de aprobación humana.
 */
export async function resolveCompanionV1Bundle(options = {}) {
  const root = options.assetsRoot ?? COMPANION_V1_DIR;
  const trace = [];
  const sprites = {};
  let present = 0;
  const entries = Object.entries(COMPANION_V1_RENDERER_PATHS).filter(([id]) => id !== "casita");
  for (const [id, rel] of entries) {
    const fileName = path.basename(rel);
    const full = path.join(root, fileName);
    const ok = await pathExists(full);
    if (ok) {
      present += 1;
      sprites[id] = { id, rendererPath: rel, format: "SVG" };
      trace.push({ kind: "companion_v1_present", id, path: rel });
    } else {
      trace.push({ kind: "companion_v1_missing", id, path: rel });
    }
  }
  const casitaOk = await pathExists(path.join(root, "casita.svg"));
  if (casitaOk) trace.push({ kind: "companion_v1_present", id: "casita", path: COMPANION_V1_RENDERER_PATHS.casita });
  return {
    id: "kort-companion-visual-v1",
    provisional: true,
    visualIdentityStatus: VISUAL_IDENTITY_PENDING,
    sprites,
    casita: casitaOk ? { rendererPath: COMPANION_V1_RENDERER_PATHS.casita } : null,
    trace,
    complete: present >= entries.length && casitaOk,
  };
}

export function rendererPathForSpriteId(spriteId) {
  if (spriteId === "sprite_notificacion" || spriteId === "sprite_conversacion") {
    return COMPANION_V1_RENDERER_PATHS[spriteId];
  }
  return COMPANION_V1_RENDERER_PATHS[spriteId] ?? COMPANION_V1_RENDERER_PATHS.sprite_reposo;
}

/**
 * Resuelve rutas del avatar original sin sustituir el personaje.
 * visualIdentityStatus permanece PENDING_HUMAN_APPROVAL; el adaptador solo enlaza archivos si existen.
 */
export async function resolveAvatarAssetBundle(options = {}) {
  const assetsRoot = options.assetsRoot ?? ORIGINAL_ASSETS_DIR;
  const manifestPath = path.join(assetsRoot, "MANIFEST.json");
  const companionV1 = await resolveCompanionV1Bundle();
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    return {
      tier: "provisional_fallback",
      visualIdentityStatus: VISUAL_IDENTITY_PENDING,
      avatarAssetTrace: [{ kind: "manifest_missing", path: manifestPath }, ...companionV1.trace],
      sprites: {},
      casita: companionV1.casita,
      companionV1,
    };
  }

  const trace = [...companionV1.trace];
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
      trace.push({ kind: "original_missing", id: entry.id, path: entry.path, fallback: "companion_v1_svg" });
    }
  }

  if (!sprites.sprite_ejecucion && sprites.sprite_pensamiento) {
    sprites.sprite_ejecucion = {
      ...sprites.sprite_pensamiento,
      id: "sprite_ejecucion",
      notes: "alias pensamiento (V28 sin hoja ejecución dedicada)"
    };
    present += 1;
    trace.push({ kind: "original_alias", id: "sprite_ejecucion", from: "sprite_pensamiento" });
  }

  let tier = "provisional_fallback";
  if (present >= required.length && required.length > 0) tier = "original_complete";
  else if (present > 0) tier = "original_partial";

  const casitaPath = path.join(assetsRoot, "environment/casita.png");
  const casitaOk = await pathExists(casitaPath);

  return {
    tier,
    visualIdentityStatus: VISUAL_IDENTITY_PENDING,
    avatarAssetTrace: trace,
    sprites,
    casita: casitaOk ? { fileUrl: "kort-asset://environment/casita.png" } : companionV1.casita,
    manifestSchema: manifest.schema ?? "unknown",
    companionV1,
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
      return "sprite_conversacion";
    case "notificacion":
      return "sprite_notificacion";
    default:
      return "sprite_reposo";
  }
}