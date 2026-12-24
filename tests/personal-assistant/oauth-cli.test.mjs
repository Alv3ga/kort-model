import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildGooglePersonalOAuthConfig,
  validateOAuthCallback,
  assertOAuthGatedAction,
  GOOGLE_OAUTH_SCOPES_MINIMAL,
  OAUTH_CREDENTIAL_KEYS
} from "../../src/personal-assistant/oauth/index.mjs";
import { createInMemoryCredentialStore } from "../../src/personal-assistant/security/credential-store.mjs";
import { createGoogleTokenClient } from "../../src/personal-assistant/oauth/google-token-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(__dirname, "../../scripts/setup-personal-oauth.mjs");

function runScript(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: path.join(__dirname, "../..") });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("close", (code) => resolve({ code, out, err }));
    child.on("error", reject);
  });
}

test("config OAuth incluye scopes mínimos y bloquea mutaciones", () => {
  const cfg = buildGooglePersonalOAuthConfig({ clientId: "fixture" });
  assert.ok(GOOGLE_OAUTH_SCOPES_MINIMAL.every((s) => cfg.scopes.includes(s)));
  assert.ok(!GOOGLE_OAUTH_SCOPES_MINIMAL.some((s) => s.includes("gmail.compose")));
  assert.equal(cfg.autoSend, false);
  assert.equal(cfg.calendarMutations, false);
  assert.throws(() => assertOAuthGatedAction("gmail.send"));
  assert.throws(() => assertOAuthGatedAction("GMAIL.SEND"));
  assert.throws(() =>
    assertOAuthGatedAction("gmail.send", { humanAuthorized: true, receiptVerified: true })
  );
  assert.throws(() => GOOGLE_OAUTH_SCOPES_MINIMAL.push("https://www.googleapis.com/auth/gmail.send"));
});

test("validación de callback sin exponer tokens", () => {
  assert.equal(validateOAuthCallback({ state: "a", expectedState: "a", codePresent: true }).ok, true);
  assert.equal(validateOAuthCallback({ state: "a", expectedState: "b", codePresent: true }).ok, false);
});

test("setup OAuth JSON ↔ refresh token client (E2E loopback)", async () => {
  const store = createInMemoryCredentialStore();
  const scopes = GOOGLE_OAUTH_SCOPES_MINIMAL.join(" ");
  const cfg = buildGooglePersonalOAuthConfig({ clientId: "e2e-client" });
  await store.set(
    OAUTH_CREDENTIAL_KEYS.googleClientId,
    Buffer.from(JSON.stringify({ client_id: cfg.clientId }), "utf8")
  );
  await store.set(
    OAUTH_CREDENTIAL_KEYS.googleRefreshToken,
    Buffer.from(JSON.stringify({ refresh_token: "ref-e2e", scope: scopes }), "utf8")
  );
  const fetchMock = async (url) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "acc-e2e", expires_in: 3600, scope: scopes }), {
        status: 200
      });
    }
    throw new Error(`fetch inesperado: ${url}`);
  };
  const client = createGoogleTokenClient({ credentialStore: store, fetch: fetchMock });
  const token = await client.getAccessToken();
  assert.equal(token, "acc-e2e");
});

test("CLI setup-personal-oauth dry-run sintético termina en verde", async () => {
  const { code, out, err } = await runScript(["--synthetic-callback"]);
  assert.equal(code, 0, err || out);
  assert.match(out, /dry-run/);
  assert.match(out, /gmail\.readonly/);
  assert.doesNotMatch(out, /synthetic-refresh-token/);
  assert.match(out, /\[REDACTED\]/);
});