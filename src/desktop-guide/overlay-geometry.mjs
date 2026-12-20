export const KORT_LIGHT = "#DCC28D";
export const DEFAULT_OVERLAY_TTL_MS = 8_000;
export const STOP_BUDGET_MS = 100;

/**
 * Convierte BoundingRectangle UIA (píxeles físicos) a DIP de Electron.
 */
export function boundingRectangleToDip(rect, dpiScale = 1) {
  const scale = Number(dpiScale) > 0 ? Number(dpiScale) : 1;
  const src = rect && typeof rect === "object" ? rect : {};
  return {
    x: Math.round((Number(src.x) || 0) / scale),
    y: Math.round((Number(src.y) || 0) / scale),
    width: Math.max(1, Math.round((Number(src.width) || 0) / scale)),
    height: Math.max(1, Math.round((Number(src.height) || 0) / scale)),
  };
}

export function computeOverlayAnnotation({
  boundingRectangle,
  dpiScale = 1,
  label = "",
  ttlMs = DEFAULT_OVERLAY_TTL_MS,
  now = Date.now(),
} = {}) {
  const dip = boundingRectangleToDip(boundingRectangle, dpiScale);
  const shortLabel = String(label ?? "").slice(0, 42);
  return {
    token: "kort-light",
    color: KORT_LIGHT,
    ring: dip,
    label: shortLabel,
    clickThrough: true,
    readOnly: true,
    ttlMs,
    expiresAt: now + ttlMs,
  };
}

export function overlayExpired(annotation, now = Date.now()) {
  if (!annotation) return true;
  return now >= Number(annotation.expiresAt);
}
