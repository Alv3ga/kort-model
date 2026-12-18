/**
 * Configuración OAuth mínima para Gmail (sin credenciales embebidas).
 * El cliente de escritorio inyectará client_id tras registro en Google Cloud Console.
 */

export const GMAIL_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose"
];

export function buildGmailOAuthConfig(options = {}) {
  const clientId = options.clientId ?? process.env.KORT_GMAIL_CLIENT_ID ?? null;
  if (!clientId && options.requireClientId) {
    throw new Error("Falta client_id OAuth; configure KORT_GMAIL_CLIENT_ID localmente (no en repo público)");
  }
  return {
    provider: "google",
    scopes: GMAIL_OAUTH_SCOPES,
    scopeRationale: {
      "gmail.readonly": "Leer hilos para clasificación y seguimiento local",
      "gmail.compose": "Crear borradores locales; sin envío automático"
    },
    clientId,
    redirectUri: options.redirectUri ?? "http://127.0.0.1:8787/oauth/google/callback",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    sendPolicy: "human-auth-required",
    autoSend: false
  };
}