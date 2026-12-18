/**
 * Permisos OAuth mínimos (sin secretos en repo público).
 */
export const GOOGLE_OAUTH_SCOPES_MINIMAL = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/calendar.readonly"
];

export const SCOPE_RATIONALE = {
  "gmail.readonly": "Leer hilos para clasificación y seguimiento local",
  "gmail.compose": "Crear borradores locales; sin envío automático",
  "calendar.readonly": "Leer eventos y conflictos; sin mutaciones de calendario"
};

export const DEFAULT_REDIRECT_URI = "http://127.0.0.1:8787/oauth/google/callback";

export const OAUTH_PROVIDER = "google";