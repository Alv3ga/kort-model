import {
  DEFAULT_REDIRECT_URI,
  GOOGLE_OAUTH_SCOPES_MINIMAL,
  OAUTH_PROVIDER,
  SCOPE_RATIONALE
} from "./google-scopes.mjs";
import { describeMutationPolicy } from "./mutation-policy.mjs";

export function buildGooglePersonalOAuthConfig(options = {}) {
  const clientId = options.clientId ?? process.env.KORT_GMAIL_CLIENT_ID ?? null;
  if (!clientId && options.requireClientId) {
    throw new Error(
      "Falta client_id OAuth; configure KORT_GMAIL_CLIENT_ID localmente (no en repo público)"
    );
  }
  return {
    provider: OAUTH_PROVIDER,
    scopes: [...GOOGLE_OAUTH_SCOPES_MINIMAL],
    scopeRationale: SCOPE_RATIONALE,
    clientId,
    redirectUri: options.redirectUri ?? DEFAULT_REDIRECT_URI,
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    sendPolicy: "human-auth-required",
    autoSend: false,
    calendarMutations: false,
    mutationPolicy: describeMutationPolicy()
  };
}

export function buildAuthorizationUrl(config, { state, codeChallenge, loginHint = null }) {
  if (!config.clientId) throw new Error("client_id requerido para URL de autorización");
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: config.scopes.join(" "),
    access_type: "offline",
    prompt: "select_account consent",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256"
  });
  if (loginHint) params.set("login_hint", String(loginHint).trim());
  return `${config.authorizationEndpoint}?${params.toString()}`;
}