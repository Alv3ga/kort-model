import { readFile } from "node:fs/promises";
import http from "node:http";
import { buildAuthorizationUrl, buildGooglePersonalOAuthConfig } from "./build-config.mjs";
import { OAUTH_CREDENTIAL_KEYS } from "./credential-keys.mjs";
import { GOOGLE_OAUTH_SCOPES_MINIMAL } from "./google-scopes.mjs";
import { assertReadonlyGoogleScopes } from "./google-token-client.mjs";
import { createOAuthState, createPkcePair, validateOAuthCallback } from "./oauth-state.mjs";
import { createActionReceipt, verifyActionReceipt } from "../security/action-receipt.mjs";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

/**
 * Parses a standard Google Cloud Desktop OAuth JSON file (`installed` or `web`).
 * Never logs or persists raw file outside sealed credential store.
 */
export async function loadGoogleDesktopClientFile(filePath) {
  const raw = JSON.parse(await readFile(filePath, "utf8"));
  const block = raw.installed ?? raw.web ?? raw;
  const clientId = typeof block?.client_id === "string" ? block.client_id.trim() : "";
  const clientSecret = typeof block?.client_secret === "string" ? block.client_secret.trim() : null;
  if (!clientId) {
    throw new Error("Archivo OAuth Google inválido: falta client_id (fail-closed)");
  }
  return { clientId, clientSecret };
}

/**
 * Exchanges authorization code + PKCE verifier for readonly Google tokens and seals them in store.
 * Fail-closed: rejects any write/send/modify scope BEFORE writing anything to the vault.
 */
export async function exchangeAndSealGoogleReadonlyTokens({
  code,
  codeVerifier,
  clientId,
  clientSecret = null,
  redirectUri,
  credentialStore,
  fetchImpl = globalThis.fetch,
  tokenEndpoint = TOKEN_ENDPOINT
}) {
  if (!credentialStore?.set) throw new Error("credentialStore obligatorio (fail-closed)");
  if (!code || !codeVerifier || !clientId || !redirectUri) {
    throw new Error("Parámetros OAuth incompletos para intercambio PKCE (fail-closed)");
  }

  const body = new URLSearchParams({
    code,
    client_id: clientId,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
    code_verifier: codeVerifier
  });
  if (clientSecret) body.set("client_secret", clientSecret);

  let res;
  try {
    res = await fetchImpl(tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
  } catch (error) {
    throw new Error(`Red OAuth offline durante intercambio: ${error?.message ?? "error"}`);
  }
  if (!res.ok) {
    throw new Error(`Intercambio OAuth rechazado: HTTP ${res.status}`);
  }
  const tokenJson = await res.json();
  const grantedScope = tokenJson.scope ?? "";

  // FAIL-CLOSED: verify strict readonly scopes BEFORE persisting anything
  const verifiedScopes = assertReadonlyGoogleScopes(grantedScope);

  if (!tokenJson.access_token) {
    throw new Error("Respuesta OAuth sin access_token (fail-closed)");
  }
  if (!tokenJson.refresh_token) {
    throw new Error(
      "Google no devolvió refresh_token (revoca el acceso previo o reautoriza con prompt=consent)"
    );
  }

  await credentialStore.set(
    OAUTH_CREDENTIAL_KEYS.googleClientId,
    Buffer.from(
      JSON.stringify({
        client_id: clientId,
        ...(clientSecret ? { client_secret: clientSecret } : {})
      }),
      "utf8"
    )
  );
  await credentialStore.set(
    OAUTH_CREDENTIAL_KEYS.googleRefreshToken,
    Buffer.from(
      JSON.stringify({
        refresh_token: tokenJson.refresh_token,
        scope: verifiedScopes.join(" ")
      }),
      "utf8"
    )
  );
  await credentialStore.set(
    OAUTH_CREDENTIAL_KEYS.googleAccessToken,
    Buffer.from(
      JSON.stringify({
        access_token: tokenJson.access_token,
        scope: verifiedScopes.join(" "),
        expires_at: Date.now() + Number(tokenJson.expires_in ?? 3600) * 1000
      }),
      "utf8"
    )
  );

  const receipt = createActionReceipt({
    action: "oauth.google.setup",
    payload: {
      scopes: verifiedScopes,
      readonlyEnforced: true,
      storageKind: credentialStore.kind ?? "sealed"
    },
    status: "proposed"
  });
  if (!verifyActionReceipt(receipt)) {
    throw new Error("Recibo OAuth corrupto (fail-closed)");
  }
  await credentialStore.set(
    OAUTH_CREDENTIAL_KEYS.setupReceipt,
    Buffer.from(JSON.stringify(receipt), "utf8")
  );

  return {
    ok: true,
    scopes: verifiedScopes,
    receipt,
    storageKind: credentialStore.kind ?? "sealed"
  };
}

/**
 * Starts a local loopback-only (127.0.0.1) OAuth PKCE S256 callback server,
 * waits for a single browser authorization callback, verifies strict readonly scopes,
 * seals credentials in DPAPI/KORT1 vault, and closes immediately.
 */
export async function startGoogleReadonlyLoopbackConnect({
  clientId,
  clientSecret = null,
  loginHint = null,
  credentialStore,
  port = 8787,
  callbackPath = "/oauth/google/callback",
  timeoutMs = 180_000,
  fetchImpl = globalThis.fetch,
  tokenEndpoint = TOKEN_ENDPOINT
}) {
  if (!clientId) {
    throw new Error("Falta clientId OAuth de Google (configura KORT_GMAIL_CLIENT_ID o --credentials-file)");
  }
  if (!credentialStore?.set) {
    throw new Error("credentialStore obligatorio (fail-closed)");
  }

  const state = createOAuthState();
  const pkce = createPkcePair();

  let resolveResult;
  let rejectResult;
  const completed = new Promise((res, rej) => {
    resolveResult = res;
    rejectResult = rej;
  });
  // Prevent premature unhandledRejection if callback fails before caller awaits waitForCompletion().
  completed.catch(() => {});

  let settled = false;
  let timer = null;

  const server = http.createServer(async (req, res) => {
    const finishHtml = (status, title, message) => {
      const body = `<!DOCTYPE html><html lang="es"><meta charset="utf-8"><title>${title}</title><body style="font-family:Segoe UI,sans-serif;background:#0f172a;color:#f8fafc;padding:32px"><h2>${title}</h2><p>${message}</p></body></html>`;
      res.writeHead(status, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store"
      });
      res.end(body);
    };

    try {
      const address = server.address();
      const listenPort = typeof address === "object" && address ? address.port : port;
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${listenPort}`);
      if (req.method !== "GET" || url.pathname !== callbackPath) {
        return finishHtml(404, "Ruta no encontrada", "Callback OAuth no coincide.");
      }
      if (settled) {
        return finishHtml(409, "Sesión ya procesada", "Puedes cerrar esta pestaña.");
      }

      const receivedState = url.searchParams.get("state") ?? "";
      const code = url.searchParams.get("code") ?? "";
      const oauthError = url.searchParams.get("error") ?? "";

      const check = validateOAuthCallback({
        state: receivedState,
        expectedState: state,
        codePresent: Boolean(code),
        error: oauthError || undefined
      });
      if (!check.ok) {
        settled = true;
        finishHtml(400, "Autorización cancelada o inválida", `Motivo: ${check.reason}`);
        clearTimeout(timer);
        server.close();
        rejectResult(new Error(`Callback OAuth inválido: ${check.reason}`));
        return;
      }

      const redirectUri = `http://127.0.0.1:${listenPort}${callbackPath}`;
      const sealed = await exchangeAndSealGoogleReadonlyTokens({
        code,
        codeVerifier: pkce.verifier,
        clientId,
        clientSecret,
        redirectUri,
        credentialStore,
        fetchImpl,
        tokenEndpoint
      });

      settled = true;
      finishHtml(
        200,
        "Kort conectado en solo lectura",
        `Gmail + Calendar autorizados únicamente con scopes readonly (${GOOGLE_OAUTH_SCOPES_MINIMAL.join(", ")}). Credenciales selladas en bóveda local. Ya puedes cerrar esta pestaña.`
      );
      clearTimeout(timer);
      server.close();
      resolveResult(sealed);
    } catch (error) {
      settled = true;
      finishHtml(
        403,
        "Conexión rechazada (fail-closed)",
        error instanceof Error ? error.message : "Error validando permisos."
      );
      clearTimeout(timer);
      server.close();
      rejectResult(error);
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const redirectUri = `http://127.0.0.1:${actualPort}${callbackPath}`;
  const config = buildGooglePersonalOAuthConfig({
    clientId,
    redirectUri,
    requireClientId: true
  });
  const authorizationUrl = buildAuthorizationUrl(config, {
    state,
    codeChallenge: pkce.challenge,
    loginHint
  });

  timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      server.close();
      rejectResult(new Error(`Tiempo agotado (${timeoutMs}ms) esperando autorización en navegador`));
    }
  }, timeoutMs);

  return {
    port: actualPort,
    redirectUri,
    authorizationUrl,
    state,
    scopes: config.scopes,
    waitForCompletion: () => completed,
    cancel() {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        server.close();
        rejectResult(new Error("Conexión OAuth cancelada"));
      }
    }
  };
}
