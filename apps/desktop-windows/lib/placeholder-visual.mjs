/**
 * Representación visual PROVISIONAL — desacoplada del personaje final.
 * visualIdentityStatus permanece PENDING_HUMAN_APPROVAL; no sprites ni paleta definitiva.
 */

import { DESKTOP_WINDOW_SIZE, WINDOW_UI_RECTS } from "./window-geometry.mjs";

export const PLACEHOLDER_VISUAL_ID = "provisional-geometry-v0";

/** Slots de geometría neutra (solo layout; sin asset final). */
export function createPlaceholderVisualSpec(options = {}) {
  const width = options.width ?? 72;
  const height = options.height ?? 88;
  return Object.freeze({
    id: PLACEHOLDER_VISUAL_ID,
    provisional: true,
    pendingHumanApproval: true,
    body: { shape: "rounded-rect", width, height, borderRadius: 18 },
    face: { shape: "ellipse", width: 40, height: 28, offsetY: -8 },
    anchor: { foot: "bottom-center", offsetXPx: 0, offsetYPx: 0 },
    label: "PLACEHOLDER — identidad visual pendiente de aprobación humana",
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
];

/**
 * Regiones interactivas relativas al origen de la ventana (para hit-test / click-through).
 * Alineadas con `WINDOW_UI_RECTS` / styles.css.
 */
export function computeInteractiveRegions(
  windowSize = DESKTOP_WINDOW_SIZE,
  _bubbleRect,
  _spec = createPlaceholderVisualSpec(),
  layoutOffset = { x: 0, y: 0 },
) {
  const regions = [];
  for (const [key, id] of INTERACTIVE_UI_KEYS) {
    const base = WINDOW_UI_RECTS[key];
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