/** Estados obligatorios del compañero flotante (UI-agnóstico). */
export const COMPANION_STATES = Object.freeze([
  "aparicion",
  "reposo",
  "escucha",
  "pensamiento",
  "ejecucion",
  "respuesta",
  "curiosidad",
  "recepcion_documento",
  "conversacion",
  "notificacion",
  "regreso",
]);

/** Alias de UI: nombres de capacidad → estado real del motor. */
export const COMPANION_STATE_UI_ALIAS = Object.freeze({
  retirada: "regreso",
  acompanamiento: "conversacion",
  aviso: "notificacion",
  resultados: "respuesta",
  regreso_casa: "regreso",
});

/** La identidad visual final no está aprobada; el shell no debe cargar assets definitivos. */
export const VISUAL_IDENTITY_PENDING = "PENDING_HUMAN_APPROVAL";

export const DEFAULT_HOME_ANCHOR = Object.freeze({
  monitorIndex: 0,
  corner: "bottom-right",
  marginPx: 16,
});

export const DEFAULT_COMPANION_SIZE = Object.freeze({ width: 96, height: 120 });