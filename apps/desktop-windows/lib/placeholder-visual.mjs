/**
 * Capa visual interina (companion-v1 SVG) — desacoplada del personaje final aprobado.
 * visualIdentityStatus permanece PENDING_HUMAN_APPROVAL.
 */

import { DESKTOP_WINDOW_SIZE, WINDOW_UI_RECTS } from "./window-geometry.mjs";
import { COMPANION_V1_RENDERER_PATHS } from "./avatar-assets.mjs";

export const PLACEHOLDER_VISUAL_ID = "kort-companion-visual-v1";

/** Especificación de layout + enlaces a SVG interinos en `assets/companion-v1/`. */
export function createPlaceholderVisualSpec(options = {}) {
  const width = options.width ?? 96;
  const height = options.height ?? 110;
  return Object.freeze({
    id: PLACEHOLDER_VISUAL_ID,
    provisional: true,
    pendingHumanApproval: true,
    avatarSlot: { width, height, foot: "bottom-center" },
    casita: { rendererPath: COMPANION_V1_RENDERER_PATHS.casita, width: 72, height: 48 },
    defaultSprite: COMPANION_V1_RENDERER_PATHS.sprite_reposo,
    label: "COMPANION V1 PLACEHOLDER — identidad visual pendiente de aprobación humana",
  });
}

function shiftRegion(region, layoutOffset) {
  if (!layoutOffset?.x && !layoutOffset?.y) return region;
  return {
    ...region,
    x: region.x + layoutOffset.x,
    y: region.y + layoutOffset.y,
  };
}

const INTERACTIVE_UI_KEYS = [
  ["avatar", "avatar"],
  ["bubble", "bubble"],
  ["quickForm", "quick-input"],
  ["ptt", "ptt"],
  ["silentToggle", "silent-toggle"],
  ["alertChip", "alert-chip"],
  ["bubbleExpand", "bubble-expand"],
  ["attachDoc", "attach-doc"],
  ["stopBtn", "stop-kort"],
  ["expandSpace", "expand-space"],
  ["closePresence", "close-presence"],
];

const SILENT_INTERACTIVE_UI_KEYS = [
  ["avatar", "avatar"],
];

/**
 * Regiones interactivas relativas al origen de la ventana (para hit-test / click-through).
 * Alineadas con `WINDOW_UI_RECTS` / styles.css.
 */
export function computeInteractiveRegions(
  windowSize = DESKTOP_WINDOW_SIZE,
  _bubbleRect,
  spec = createPlaceholderVisualSpec(),
  layoutOffset = { x: 0, y: 0 },
) {
  const silent = spec?.presence === "silent" || _bubbleRect?.presence === "silent";
  const keys = silent ? SILENT_INTERACTIVE_UI_KEYS : INTERACTIVE_UI_KEYS;
  const rects = silent ? { avatar: WINDOW_UI_RECTS.avatar } : WINDOW_UI_RECTS;
  const regions = [];
  for (const [key, id] of keys) {
    const base = rects[key] ?? WINDOW_UI_RECTS[key];
    if (!base) continue;
    regions.push({ id, ...shiftRegion(base, layoutOffset) });
  }
  return regions;
}

export function pointInRegions(x, y, regions) {
  return regions.some((r) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
}

/** Sin solapamiento vertical entre bocadillo y formulario rápido (tests de regresión). */
export function bubbleAndQuickFormSeparated(uiRects = WINDOW_UI_RECTS) {
  const bubbleBottom = uiRects.bubble.y + uiRects.bubble.height;
  return bubbleBottom <= uiRects.quickForm.y;
}