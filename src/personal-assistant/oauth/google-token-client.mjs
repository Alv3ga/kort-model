import { createHash } from "node:crypto";
import { GOOGLE_OAUTH_SCOPES_MINIMAL } from "./google-scopes.mjs";
import { OAUTH_CREDENTIAL_KEYS } from "./credential-keys.mjs";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const FORBIDDEN_SCOPE_FRAGMENTS = [
  "gmail.compose",
  "gmail.send",
  "gmail.modify",
  "calendar.events",
  "/auth/calendar" // sin .readonly implica escritura en algunos grants legacy
];

/** Fail-closed: rechaza scopes de escritura explícitos. */
export function assertReadonlyGoogleScopes(scopeString) {
  const scopes = String(scopeString ?? "")
    .split(/\s+/)
    .filter(Boolean);
  for (const s of scopes) {
    const lower = s.toLowerCase();
    if (FORBIDDEN_SCOPE_FRAGMENTS.some(f => lower.includes(f) && !lower.includes("readonly"))) {
      throw new Error(`Scope de escritura rechazado (fail-closed): ${s}`);
    }
    if (lower.includes("gmail.compose") || lower.includes("gmail.send") || lower.includes("gmail.modify")) {
      throw new Error(`Scope Gmail mutación rechazado: ${s}`);
    }
  }
  for (const required of GOOGLE_OAUTH_SCOPES_MINIMAL) {
    if (!scopes.includes(required)) {
      throw new Error(`Scope mínimo ausente (fail-closed): ${required}`);
    }
  }
  return scopes;
}

function transitionReceipt(action, detail) {
  const body = { action, detail, at: new Date().toISOString() };
  return { ...body, sha256: createHash("sha256").update(JSON.stringify(body)).digest("hex") };
}

/**
 * Cliente OAuth Google con refresh y fetch inyectable (tests loopback).
 */
export function createGoogleTokenClient(options = {}) {
  const store = options.credentialStore;
  if (!store?.get) throw new Error("credentialStore obligatorio (fail-closed)");
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const clientId = options.clientId ?? null;
  const clientSecret = options.clientSecret ?? null;

  async function readJson(key) {
    const buf = await store.get(key);
    if (!buf) return null;
    const raw = buf.toString("utf8");
    try {
      return JSON.parse(raw);
    } catch {
      if (key === OAUTH_CREDENTIAL_KEYS.googleClientId) {
        return raw ? { client_id: raw } : null;
      }
      if (key === OAUTH_CREDENTIAL_KEYS.googleRefreshToken) {
        return raw
          ? { refresh_token: raw, scope: GOOGLE_OAUTH_SCOPES_MINIMAL.join(" ") }
          : null;
      }
      throw new Error(`Credencial OAuth corrupta para ${key} (fail-closed)`);
    }
  }

  async function writeJson(key, value) {
    await store.set(key, Buffer.from(JSON.stringify(value), "utf8"));
  }

  async function getAccessToken() {
    const cached = await readJson(OAUTH_CREDENTIAL_KEYS.googleAccessToken);
    const now = Date.now();
    if (cached?.access_token && cached.expires_at && cached.expires_at > now + 30_000) {
      assertReadonlyGoogleScopes(cached.scope ?? GOOGLE_OAUTH_SCOPES_MINIMAL.join(" "));
      return cached.access_token;
    }
    const refreshed = await refreshAccessToken();
    return refreshed.access_token;
  }

  async function refreshAccessToken() {
    const refresh = await readJson(OAUTH_CREDENTIAL_KEYS.googleRefreshToken);
    if (!refresh?.refresh_token) {
      throw new Error("Sin refresh_token almacenado (fail-closed)");
    }
    const clientRecord = await readJson(OAUTH_CREDENTIAL_KEYS.googleClientId);
    const id = clientId ?? clientRecord?.client_id ?? null;
    const secret = clientSecret ?? clientRecord?.client_secret ?? null;
    if (!id) throw new Error("client_id ausente para refresh (fail-closed)");
    assertReadonlyGoogleScopes(refresh.scope ?? GOOGLE_OAUTH_SCOPES_MINIMAL.join(" "));
    if (!fetchImpl) throw new Error("fetch no disponible (fail-closed)");

    const body = new URLSearchParams({
      client_id: id,
      refresh_token: refresh.refresh_token,
      grant_type: "refresh_token"
    });
    if (secret) body.set("client_secret", secret);

    let res;
    try {
      res = await fetchImpl(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body
      });
    } catch (error) {
      throw new Error(`Red OAuth offline: ${error?.message ?? "error"}`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`OAuth refresh denegado: HTTP ${res.status}`);
    }
    if (res.status === 429) {
      throw new Error("OAuth rate limit (429)");
    }
    if (res.status >= 500) {
      throw new Error(`OAuth servidor error: HTTP ${res.status}`);
    }
    if (!res.ok) {
      throw new Error(`OAuth refresh falló: HTTP ${res.status}`);
    }
    const json = await res.json();
    assertReadonlyGoogleScopes(json.scope ?? refresh.scope ?? GOOGLE_OAUTH_SCOPES_MINIMAL.join(" "));
    const record = {
      access_token: json.access_token,
      scope: json.scope ?? refresh.scope,
      expires_at: Date.now() + (Number(json.expires_in ?? 3600) * 1000)
    };
    await writeJson(OAUTH_CREDENTIAL_KEYS.googleAccessToken, record);
    const rec = transitionReceipt("oauth.token.refresh", { expires_at: record.expires_at });
    return { access_token: record.access_token, receipt: rec };
  }

  async function authorizedFetch(url, init = {}) {
    const token = await getAccessToken();
    const headers = { ...(init.headers ?? {}), Authorization: `Bearer ${token}` };
    let res;
    try {
      res = await fetchImpl(url, { ...init, headers });
    } catch (error) {
      throw new Error(`Red OAuth offline: ${error?.message ?? "error"}`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`API Google denegada: HTTP ${res.status}`);
    }
    if (res.status === 429) throw new Error("API Google rate limit (429)");
    if (res.status >= 500) throw new Error(`API Google error servidor: HTTP ${res.status}`);
    return res;
  }

  return { getAccessToken, refreshAccessToken, authorizedFetch, assertReadonlyGoogleScopes };
}