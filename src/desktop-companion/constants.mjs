/** Estados obligatorios del compañero flotante (UI-agnóstico). */
export const COMPANION_STATES = Object.freeze([
  "reposo",
  "escucha",
  "pensamiento",
  "conversacion",
  "notificacion",
  "regreso",
]);

/** La identidad visual final no está aprobada; el shell no debe cargar assets definitivos. */
export const VISUAL_IDENTITY_PENDING = "PENDING_HUMAN_APPROVAL";

export const DEFAULT_HOME_ANCHOR = Object.freeze({
  monitorIndex: 0,
  corner: "bottom-right",
  marginPx: 16,
});

export const DEFAULT_COMPANION_SIZE = Object.freeze({ width: 96, height: 120 });