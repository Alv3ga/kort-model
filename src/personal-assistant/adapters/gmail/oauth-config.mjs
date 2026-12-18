/**
 * Configuración OAuth mínima para Gmail (sin credenciales embebidas).
 * Reutiliza el módulo oauth/ (Gmail + Calendar readonly).
 */

import { buildGooglePersonalOAuthConfig } from "../../oauth/build-config.mjs";

export { GOOGLE_OAUTH_SCOPES_MINIMAL as GMAIL_OAUTH_SCOPES } from "../../oauth/google-scopes.mjs";

export function buildGmailOAuthConfig(options = {}) {
  return buildGooglePersonalOAuthConfig(options);
}