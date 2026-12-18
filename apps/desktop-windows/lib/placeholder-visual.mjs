/**
 * Representación visual PROVISIONAL — desacoplada del personaje final.
 * visualIdentityStatus permanece PENDING_HUMAN_APPROVAL; no sprites ni paleta definitiva.
 */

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

/**
 * Regiones interactivas relativas al origen de la ventana (para hit-test / click-through).
 * @param {{ width: number, height: number }} windowSize
 * @param {{ x: number, y: number, width: number, height: number } | null} bubbleRect
 */
function shiftRegion(region, layoutOffset) {
  if (!layoutOffset?.x && !layoutOffset?.y) return region;
  return {
    ...region,
    x: region.x + layoutOffset.x,
    y: region.y + layoutOffset.y,
  };
}

export function computeInteractiveRegions(
  windowSize,
  bubbleRect,
  spec = createPlaceholderVisualSpec(),
  layoutOffset = { x: 0, y: 0 },
) {
  const avatarW = spec.body.width + 24;
  const avatarH = spec.body.height + 24;
  const avatar = shiftRegion(
    {
      x: Math.max(0, Math.floor((windowSize.width - avatarW) / 2)),
      y: windowSize.height - avatarH - 8,
      width: avatarW,
      height: avatarH,
    },
    layoutOffset,
  );
  const regions = [{ id: "avatar", ...avatar }];
  if (bubbleRect) {
    regions.push({ id: "bubble", ...shiftRegion(bubbleRect, layoutOffset) });
  }
  const inputBar = shiftRegion(
    {
      id: "quick-input",
      x: 8,
      y: windowSize.height - avatarH - 56,
      width: windowSize.width - 16,
      height: 44,
    },
    layoutOffset,
  );
  regions.push(inputBar);
  return regions;
}

export function pointInRegions(x, y, regions) {
  return regions.some((r) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
}