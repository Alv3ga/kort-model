import { DEFAULT_DOMAIN } from "./domains/skill-packs.mjs";
import { reply } from "./conversation.mjs";
import { resolveLanguage, resolveLocale } from "./i18n/index.mjs";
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
  chat = null,
  proceduralRules = null,
  namespace = DEFAULT_DOMAIN,
  crossNamespaceGrants = [],
  language = "es",
  locale = null,
  dailyCapabilities = null
}) {
  const resolvedChat = chat ?? providerChat(modelProvider);
  const lang = resolveLanguage(language);
  const jur = resolveLocale(locale, lang);
  const base = {
    memory,
    session,
    founder,
    loadFounder,
    financeText,
    modelProvider,
    chat: resolvedChat,
    proceduralRules,
    namespace,
    crossNamespaceGrants,
    language: lang,
    locale: jur,
    dailyCapabilities
  };
  return {
    ...base,
    turn(text, turnOptions = {}) {
      return reply({
        text,
        ...base,
        namespace: turnOptions.namespace ?? namespace,
        crossNamespaceGrants: turnOptions.crossNamespaceGrants ?? crossNamespaceGrants,
        language: turnOptions.language ?? lang,
        locale: turnOptions.locale ?? jur
      });
    },
    setLanguage(nextLang) {
      base.language = resolveLanguage(nextLang);
      base.locale = resolveLocale(null, base.language);
    },
    setNamespace(nextNs) {
      base.namespace = nextNs ?? DEFAULT_DOMAIN;
    }
  };
}