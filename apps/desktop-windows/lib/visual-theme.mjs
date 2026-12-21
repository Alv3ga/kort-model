/**
 * Arquitectura intercambiable de recursos visuales.
 * El contrato SSE no depende de personaje, casita, escalas ni superficies.
 * visualIdentityStatus permanece PENDING_HUMAN_APPROVAL.
 */
export const KORT_VISUAL_THEME_V3 = Object.freeze({
  id: "kort-alpine-v3-candidate",
  visualIdentityStatus: "PENDING_HUMAN_APPROVAL",
  assetsRoot: "assets/kort-original",
  palette: Object.freeze({
    ivory: "#f7f5eb",
    ivorySoft: "#f7f5ebf2",
    alpine: "#244b40",
    alpineDeep: "#19382e",
    ink: "#233d35",
    gold: "#dcc28d",
    mist: "#c9c8b9",
  }),
  sourceFrame: Object.freeze({ width: 96, height: 110 }),
  avatarCss: Object.freeze({ width: 108, height: 124 }),
  house: Object.freeze({ width: 72, height: 48 }),
  window: Object.freeze({ width: 360, height: 320 }),
  scaleLimits: Object.freeze({ min: 0.85, max: 1.2 }),
  safeAreaPx: 8,
  surfaces: Object.freeze({
    silent: "presence-silent",
    compact: "presence-compact",
    expanded: "presence-expanded",
  }),
});

export function resolveVisualAsset(theme, relativePath) {
  const root = theme?.assetsRoot ?? KORT_VISUAL_THEME_V3.assetsRoot;
  const rel = String(relativePath ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!rel || rel.includes("..")) throw new Error("ruta visual no válida");
  return `${root}/${rel}`;
}
