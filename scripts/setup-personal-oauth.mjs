#!/usr/bin/env node
/**
 * Asistente local para preparar OAuth Google (Gmail + Calendar readonly).
 * Modo dry-run por defecto en CI; sin tokens en logs ni en el repositorio.
 */
import { execFile } from "node:child_process";
import process from "node:process";
import { createInMemoryCredentialStore, createSystemCredentialStore } from "../src/personal-assistant/security/credential-store.mjs";
import { createActionReceipt, verifyActionReceipt } from "../src/personal-assistant/security/action-receipt.mjs";
import {
  buildGooglePersonalOAuthConfig,
  buildAuthorizationUrl,
  createOAuthState,
  createPkcePair,
  validateOAuthCallback,
  redactTokenForLog,
  OAUTH_CREDENTIAL_KEYS,
  describeMutationPolicy,
  loadGoogleDesktopClientFile,
  startGoogleReadonlyLoopbackConnect
} from "../src/personal-assistant/oauth/index.mjs";

function argValue(argv, name) {
  const idx = argv.indexOf(name);
  if (idx < 0) return "";
  const val = argv[idx + 1];
  return val && !val.startsWith("--") ? val : "";
}

function parseArgs(argv) {
  const connect = argv.includes("--connect");
  const dryRun = !connect && !argv.includes("--apply");
  const synthetic = argv.includes("--synthetic-callback");
  const openBrowser = argv.includes("--open");
  const credentialsFile = argValue(argv, "--credentials-file");
  const loginHint = argValue(argv, "--login-hint") || null;
  const vaultDir = argValue(argv, "--vault-dir");
  const portRaw = argValue(argv, "--port");
  const port = portRaw ? Number(portRaw) : 8787;
  return { connect, dryRun, synthetic, openBrowser, credentialsFile, loginHint, vaultDir, port };
}

function tryOpenBrowser(url) {
  if (process.platform === "win32") {
    execFile("cmd.exe", ["/c", "start", "", url], { windowsHide: true }, () => {});
  }
}

function log(step, message) {
  process.stdout.write(`[${step}] ${message}\n`);
}

async function main() {
  const { connect, dryRun, synthetic, openBrowser, credentialsFile, loginHint, vaultDir, port } = parseArgs(
    process.argv.slice(2)
  );
  const mutationPolicy = describeMutationPolicy();
  log("política", JSON.stringify(mutationPolicy));

  if (connect) {
    let clientId = process.env.KORT_GMAIL_CLIENT_ID ?? "";
    let clientSecret = process.env.KORT_GMAIL_CLIENT_SECRET ?? null;
    if (credentialsFile) {
      const loaded = await loadGoogleDesktopClientFile(credentialsFile);
      clientId = loaded.clientId;
      clientSecret = loaded.clientSecret;
    }
    if (!clientId) {
      throw new Error(
        "Falta credencial OAuth Desktop de Google. Pasa --credentials-file <client_secret.json> o define KORT_GMAIL_CLIENT_ID."
      );
    }
    const store = await createSystemCredentialStore({ dir: vaultDir || undefined });
    const session = await startGoogleReadonlyLoopbackConnect({
      clientId,
      clientSecret,
      loginHint,
      credentialStore: store,
      port
    });
    log("redirect", session.redirectUri);
    log("scopes", session.scopes.join(", "));
    log("url", session.authorizationUrl);
    log("espera", "Abre la URL anterior en tu navegador y pulsa «Permitir» (solo lectura).");
    if (openBrowser) {
      tryOpenBrowser(session.authorizationUrl);
    }
    const result = await session.waitForCompletion();
    log("conectado", `OK · bóveda=${result.storageKind} · scopes=${result.scopes.join(", ")}`);
    log("recibo", `${result.receipt.id} sha256=${result.receipt.sha256.slice(0, 12)}…`);
    log("bloqueo", "gmail.send y mutaciones de calendario siguen bloqueados fail-closed.");
    return;
  }

  const config = buildGooglePersonalOAuthConfig({
    clientId: dryRun ? "synthetic-client-id-public-fixture" : undefined,
    requireClientId: !dryRun
  });

  const store = dryRun ? createInMemoryCredentialStore() : await createSystemCredentialStore();
  const state = createOAuthState();
  const pkce = createPkcePair();
  const authUrl = buildAuthorizationUrl(config, { state, codeChallenge: pkce.challenge });

  log("paso-1", "Cree un proyecto en Google Cloud Console (uso privado). No commitear credenciales.");
  log("paso-2", `Habilite Gmail API y Calendar API. Scopes: ${config.scopes.join(", ")}`);
  log("paso-3", `Registre redirect: ${config.redirectUri}`);
  log("paso-4", "Defina KORT_GMAIL_CLIENT_ID en el entorno local del escritorio.");
  log("paso-5", `Abra la URL de autorización (PKCE S256) cuando el humano decida:`);
  log("url", authUrl);
  log("pkce", `verifier almacenado localmente (${pkce.verifier.length} chars, no se imprime)`);

  const scopeString = config.scopes.join(" ");
  await store.set(
    OAUTH_CREDENTIAL_KEYS.googleClientId,
    Buffer.from(JSON.stringify({ client_id: config.clientId ?? "" }), "utf8")
  );

  if (synthetic) {
    const check = validateOAuthCallback({
      state,
      expectedState: state,
      codePresent: true
    });
    if (!check.ok) throw new Error(`Callback sintético inválido: ${check.reason}`);
    const tokenFixture = "synthetic-refresh-token-demo-only";
    await store.set(
      OAUTH_CREDENTIAL_KEYS.googleRefreshToken,
      Buffer.from(JSON.stringify({ refresh_token: tokenFixture, scope: scopeString }), "utf8")
    );
    log("token", `refresh ${redactTokenForLog(tokenFixture)}`);
    const receipt = createActionReceipt({
      action: "oauth.google.setup",
      payload: { scopes: config.scopes, dryRun },
      status: "proposed"
    });
    if (!verifyActionReceipt(receipt)) throw new Error("Recibo OAuth inválido");
    await store.set(OAUTH_CREDENTIAL_KEYS.setupReceipt, Buffer.from(JSON.stringify(receipt), "utf8"));
    log("recibo", `setup ${receipt.id} sha256=${receipt.sha256.slice(0, 12)}…`);
  }

  if (dryRun) {
    log("modo", "dry-run: sin intercambio real de tokens. Use --apply solo en máquina del usuario.");
  } else {
    log("modo", "apply: enlazar almacén OS; complete el flujo en el navegador.");
  }

  log("bloqueo", "gmail.send y calendar.* mutaciones siguen bloqueados hasta autorización humana explícita.");
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : err}\n`);
  process.exit(1);
});