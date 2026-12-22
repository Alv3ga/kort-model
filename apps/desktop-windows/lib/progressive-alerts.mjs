import { importKort } from "./kort-runtime-resolver.mjs";

const { COMPANION_STATES } = await importKort("src/desktop-companion/index.mjs");

export const ALERT_LEVELS = Object.freeze(["discreto", "aviso", "requiere_atencion"]);

/**
 * Mapea estado del compañero + cola de avisos a intensidad progresiva (anti-interrupción en pensamiento).
 */
export function resolveAlertLevel({ state, pendingNotification, bubbleKind }) {
  if (!COMPANION_STATES.includes(state)) return "discreto";
  if (state === "pensamiento") return "discreto";
  if (state === "notificacion") {
    const pr = pendingNotification?.priority ?? "normal";
    if (pr === "critica" || pr === "alta") return "requiere_atencion";
    return "aviso";
  }
  if (state === "conversacion" && bubbleKind === "dialogo") return "aviso";
  if (state === "escucha") return "discreto";
  if (pendingNotification && (pendingNotification.priority === "alta" || pendingNotification.priority === "critica")) {
    return "requiere_atencion";
  }
  if (pendingNotification) return "aviso";
  return "discreto";
}

export function alertLevelRank(level) {
  const order = { discreto: 0, aviso: 1, requiere_atencion: 2 };
  return order[level] ?? 0;
}