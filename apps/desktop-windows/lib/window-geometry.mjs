/**
 * Geometría de la ventana transparente Windows (360×320) respecto al compañero (96×120).
 * Módulo puro, sin Electron, para tests deterministas de cero recorte.
 */

export const DESKTOP_WINDOW_SIZE = Object.freeze({ width: 360, height: 320 });

/** Desplazamiento ventana = companionTopLeft + offset (véase main.mjs syncWindowToCompanion). */
export const COMPANION_TO_WINDOW_OFFSET = Object.freeze({
  x: -Math.floor(DESKTOP_WINDOW_SIZE.width / 2) + 48,
  y: -DESKTOP_WINDOW_SIZE.height + 24,
});

/** Rectángulos de UI alineados con apps/desktop-windows/renderer/styles.css (peor caso sin recorte). */
export const WINDOW_UI_RECTS = Object.freeze({
  avatar: { x: 126, y: 188, width: 108, height: 124 },
  bubble: { x: 12, y: 28, width: 336, height: 88 },
  quickForm: { x: 8, y: 120, width: 344, height: 40 },
  ptt: { x: 12, y: 204, width: 32, height: 32 },
  silentToggle: { x: 316, y: 204, width: 32, height: 32 },
  alertChip: { x: 324, y: 8, width: 28, height: 28 },
  bubbleExpand: { x: 12, y: 128, width: 120, height: 18 },
  stateLabel: { x: 118, y: 164, width: 124, height: 20 },
  attachDoc: { x: 48, y: 204, width: 32, height: 32 },
  stopBtn: { x: 84, y: 204, width: 32, height: 32 },
  expandSpace: { x: 244, y: 204, width: 32, height: 32 },
  closePresence: { x: 280, y: 204, width: 32, height: 32 },
});

export const SILENT_UI_RECTS = Object.freeze({
  avatar: WINDOW_UI_RECTS.avatar,
  stateLabel: { x: 118, y: 168, width: 124, height: 20 },
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * @param {{ x: number, y: number }} companionPos — esquina superior-izquierda del slot 96×120
 * @param {{ width: number, height: number }} [windowSize]
 */
export function idealWindowBounds(companionPos, windowSize = DESKTOP_WINDOW_SIZE) {
  return {
    x: companionPos.x + COMPANION_TO_WINDOW_OFFSET.x,
    y: companionPos.y + COMPANION_TO_WINDOW_OFFSET.y,
    width: windowSize.width,
    height: windowSize.height,
  };
}

/**
 * @param {{ x: number, y: number, width: number, height: number }} bounds
 * @param {{ x: number, y: number, width: number, height: number }} workArea
 */
export function clampWindowBoundsToWorkArea(bounds, workArea) {
  const maxX = workArea.x + workArea.width - bounds.width;
  const maxY = workArea.y + workArea.height - bounds.height;
  return {
    x: Math.round(clamp(bounds.x, workArea.x, maxX)),
    y: Math.round(clamp(bounds.y, workArea.y, maxY)),
    width: bounds.width,
    height: bounds.height,
  };
}

/**
 * Mantiene avatar, bocadillo y formulario dentro de la ventana tras translate(layoutOffset).
 * @param {{ x: number, y: number }} desiredOffset — compensación ideal (ideal − acotada)
 */
export function constrainLayoutOffset(desiredOffset, windowSize = DESKTOP_WINDOW_SIZE, uiRects = WINDOW_UI_RECTS) {
  let minOx = -Infinity;
  let maxOx = Infinity;
  let minOy = -Infinity;
  let maxOy = Infinity;
  for (const rect of Object.values(uiRects)) {
    minOx = Math.max(minOx, -rect.x);
    maxOx = Math.min(maxOx, windowSize.width - rect.x - rect.width);
    minOy = Math.max(minOy, -rect.y);
    maxOy = Math.min(maxOy, windowSize.height - rect.y - rect.height);
  }
  return {
    x: Math.round(clamp(desiredOffset.x, minOx, maxOx)),
    y: Math.round(clamp(desiredOffset.y, minOy, maxOy)),
  };
}

/**
 * @param {{ x: number, y: number }} companionPos
 * @param {{ x: number, y: number, width: number, height: number }} workArea
 */
export function computeWindowPlacement(companionPos, workArea, windowSize = DESKTOP_WINDOW_SIZE) {
  const ideal = idealWindowBounds(companionPos, windowSize);
  const bounds = clampWindowBoundsToWorkArea(ideal, workArea);
  const desiredOffset = { x: ideal.x - bounds.x, y: ideal.y - bounds.y };
  const layoutOffset = constrainLayoutOffset(desiredOffset, windowSize);
  return Object.freeze({
    ideal,
    bounds,
    layoutOffset,
    desiredOffset,
  });
}

export function translateRect(rect, offset) {
  return {
    x: rect.x + offset.x,
    y: rect.y + offset.y,
    width: rect.width,
    height: rect.height,
  };
}

export function layoutUiRectsWithOffset(layoutOffset, uiRects = WINDOW_UI_RECTS) {
  const out = {};
  for (const [key, rect] of Object.entries(uiRects)) {
    out[key] = translateRect(rect, layoutOffset);
  }
  return out;
}

/** Rectángulo [a,b] × [c,d] estrictamente dentro del contenedor (0 px de desbordamiento). */
export function rectFullyInside(rect, container) {
  return (
    rect.x >= container.x &&
    rect.y >= container.y &&
    rect.x + rect.width <= container.x + container.width &&
    rect.y + rect.height <= container.y + container.height
  );
}

export function windowBoundsInsideWorkArea(bounds, workArea) {
  return rectFullyInside(bounds, workArea);
}