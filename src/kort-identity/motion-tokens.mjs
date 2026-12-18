/** Tokens de movimiento unificados (CSS custom properties + metadatos JS). */

export const MOTION_SURFACES = Object.freeze(["windows", "kortia", "mobile"]);

export const MOTION_DURATIONS_MS = Object.freeze({
  reposo: 3200,
  escucha: 1800,
  pensamiento: 2400,
  ejecucion: 900,
  recepcion_documento: 2200,
  respuesta: 1400,
  aparicion: 1600,
  regreso: 1400,
});

export const MOTION_EASING = Object.freeze({
  organic: "cubic-bezier(0.37, 0, 0.63, 1)",
  attention: "cubic-bezier(0.34, 1.2, 0.64, 1)",
  cognitive: "cubic-bezier(0.45, 0, 0.55, 1)",
  work: "cubic-bezier(0.55, 0.08, 0.42, 0.92)",
  speech: "cubic-bezier(0.4, 0, 0.2, 1)",
  document: "cubic-bezier(0.25, 0.8, 0.35, 1)",
  lifecycle: "cubic-bezier(0.22, 1, 0.36, 1)",
});

/** Intensidad relativa 0–1 por superficie (escala de transformaciones). */
export const SURFACE_INTENSITY = Object.freeze({
  windows: 1,
  kortia: 0.92,
  mobile: 0.78,
});

/**
 * @param {string} state — canónico
 * @param {string} [surface]
 */
export function motionClassForState(state, surface = "windows") {
  const canon = String(state ?? "reposo");
  const surf = MOTION_SURFACES.includes(surface) ? surface : "windows";
  return `kort-motion--${canon} kort-motion-surface--${surf}`;
}

/**
 * Variables CSS para inyectar en :host o contenedor.
 * @param {string} surface
 * @param {boolean} reducedMotion
 */
export function motionCssVariables(surface = "windows", reducedMotion = false) {
  const intensity = SURFACE_INTENSITY[surface] ?? 1;
  const scale = reducedMotion ? 0 : intensity;
  return {
    "--kort-motion-intensity": String(scale),
    "--kort-motion-reposo-duration": reducedMotion ? "0ms" : `${MOTION_DURATIONS_MS.reposo}ms`,
    "--kort-motion-escucha-duration": reducedMotion ? "0ms" : `${MOTION_DURATIONS_MS.escucha}ms`,
    "--kort-motion-pensamiento-duration": reducedMotion ? "0ms" : `${MOTION_DURATIONS_MS.pensamiento}ms`,
    "--kort-motion-ejecucion-duration": reducedMotion ? "0ms" : `${MOTION_DURATIONS_MS.ejecucion}ms`,
    "--kort-motion-recepcion-duration": reducedMotion ? "0ms" : `${MOTION_DURATIONS_MS.recepcion_documento}ms`,
    "--kort-motion-respuesta-duration": reducedMotion ? "0ms" : `${MOTION_DURATIONS_MS.respuesta}ms`,
    "--kort-motion-ease-organic": MOTION_EASING.organic,
    "--kort-motion-ease-work": MOTION_EASING.work,
  };
}

export function prefersReducedMotionFromMediaQuery(mq) {
  if (!mq) return false;
  return Boolean(mq.matches);
}