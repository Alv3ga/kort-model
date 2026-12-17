import { reply } from "./conversation.mjs";
import { providerChat } from "./model-provider.mjs";

export const FOUNDER_UNVERIFIED = {
  source: "unavailable",
  verified: false,
  observedAt: null,
  freshness: "sin-fecha",
  title: "Sin verificar.",
  projects: {},
  history: [],
  disclaimer: "El registro no indica si el equipo está encendido ni si hay un proceso en ejecución."
};

/**
 * Ensambla memoria, sesión, Founder y proveedor de modelo en un único contrato de turno.
 * Cambiar `modelProvider` no altera memoria ni recibos persistidos.
 */
export function createKortContext({
  memory,
  session,
  founder = FOUNDER_UNVERIFIED,
  loadFounder = null,
  financeText = null,
  modelProvider = null,
  chat = null
}) {
  const resolvedChat = chat ?? providerChat(modelProvider);
  const base = { memory, session, founder, loadFounder, financeText, modelProvider, chat: resolvedChat };
  return {
    ...base,
    turn(text) {
      return reply({ text, ...base });
    }
  };
}