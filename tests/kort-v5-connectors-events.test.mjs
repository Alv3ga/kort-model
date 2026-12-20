import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { startConversationServer } from "../src/local-server.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { createPersonalIntelligenceEngine } from "../src/personal-assistant/personal-intelligence.mjs";
import { createLivePersonalBriefing } from "../src/personal-assistant/live-briefing.mjs";
import { describePersonalConnectors } from "../src/personal-assistant/connectors-status.mjs";
import { createInMemoryCredentialStore } from "../src/personal-assistant/security/credential-store.mjs";
import { OAUTH_CREDENTIAL_KEYS } from "../src/personal-assistant/oauth/credential-keys.mjs";
import { GOOGLE_OAUTH_SCOPES_MINIMAL } from "../src/personal-assistant/oauth/google-scopes.mjs";
import { createKortRuntimeActions } from "../src/kort-runtime-actions.mjs";

test("[V5] conectores personales se describen sin credenciales y solo lectura", async () => {
  const store = createInMemoryCredentialStore();
  const briefing = createLivePersonalBriefing({ credentialStore: store });
  const described = await describePersonalConnectors({
    personalBriefing: briefing,
    weatherMode: "synthetic",
    synthetic: true
  });
  const json = JSON.stringify(described);
  assert.equal(json.includes("refresh_token"), false);
  assert.equal(json.includes("access_token"), false);
  assert.equal(described.conectores.length, 4);
  assert.equal(described.conectores[0].implementationStatus, "implemented");
  assert.equal(described.conectores[0].liveVerificationStatus, "tested_synthetic_only");
  assert.ok(described.conectores[0].verifiedAt);
  assert.ok(described.conectores[0].verificationEvidence);
  assert.notEqual(described.conectores[0].liveVerificationStatus, "verified_live_readonly");
  assert.match(described.conectores[0].fuente, /Gmail solo lectura/);
  assert.match(described.conectores[1].fuente, /Calendar solo lectura/);
  assert.deepEqual(GOOGLE_OAUTH_SCOPES_MINIMAL, [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/calendar.readonly"
  ]);
  assert.equal(described.conectores[0].conectado, false);
});

test("[V5] revocar conectores borra tokens locales y deja de estar conectado", async () => {
  const store = createInMemoryCredentialStore();
  await store.set(OAUTH_CREDENTIAL_KEYS.googleClientId, Buffer.from("client"));
  await store.set(OAUTH_CREDENTIAL_KEYS.googleRefreshToken, Buffer.from(JSON.stringify({
    refresh_token: "refresh",
    scope: GOOGLE_OAUTH_SCOPES_MINIMAL.join(" ")
  })));
  const briefing = createLivePersonalBriefing({ credentialStore: store });
  const before = await briefing.checkConnectionStatus();
  assert.equal(before.connected, true);
  const revoked = await briefing.revokeConnection();
  assert.equal(revoked.connected, false);
  const after = await briefing.checkConnectionStatus();
  assert.equal(after.connected, false);
  assert.equal(await store.get(OAUTH_CREDENTIAL_KEYS.googleRefreshToken), null);
});

test("[V5] decisiones de acontecimientos persisten y no notifican en silencio", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-v5-events-ui-"));
  let server = null;
  try {
    const seal = await prepareSyntheticProfile(dir);
    const memory = await openMemory(dir, { seal });
    const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true, seal });
    const runtime = createKortRuntimeActions({ ttsHoldMs: 10, synthetic: true, noMolestar: true });
    await pi.evaluateContext({ memoryStore: memory });
    const credential = "b".repeat(64);
    server = await startConversationServer({
      port: 0,
      credential,
      handle: {
        exportMemory: async () => memory.exportAll(),
        listPersonalConnectors: async () => describePersonalConnectors({
          personalBriefing: createLivePersonalBriefing({ credentialStore: createInMemoryCredentialStore() }),
          weatherMode: "synthetic",
          synthetic: true
        }),
        listPersonalEvents: async () => pi.listEventsForUi({ noMolestar: true, includeSynthetic: true }),
        decidePersonalEvent: async (payload) => pi.applyUserDecision(payload.id, payload.decision, payload)
      }
    });
    const { port } = server.address();
    const headers = { authorization: `Bearer ${credential}`, "content-type": "application/json" };
    const listed = await fetch(`http://127.0.0.1:${port}/eventos-personales`, { headers });
    assert.equal(listed.status, 200);
    const body = await listed.json();
    assert.equal(body.silent, true);
    assert.equal(body.notify, false);
    assert.equal(body.events.length >= 1, true);
    const decided = await fetch(`http://127.0.0.1:${port}/eventos-personales/decision`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: body.events[0].id, decision: "remind_tomorrow" })
    });
    assert.equal(decided.status, 200);
    const decidedBody = await decided.json();
    assert.equal(decidedBody.ok, true);
    assert.equal(decidedBody.event.status, "snoozed");
    const connectors = await fetch(`http://127.0.0.1:${port}/conectores-personales`, { headers });
    const connectorBody = await connectors.json();
    assert.equal(JSON.stringify(connectorBody).includes("client_secret"), false);
    await memory.close();
    void runtime;
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test("[V5] fuera de modo sintético no se inventan acontecimientos", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-v5-events-live-empty-"));
  try {
    const seal = await prepareSyntheticProfile(dir);
    const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: false, seal });
    const listed = await pi.listEventsForUi({ includeSynthetic: false });
    assert.equal(listed.events.length, 0);
    const evaluated = await pi.evaluateContext({});
    assert.equal(evaluated.proposals.length, 0);
    assert.match(evaluated.text, /Sin datos verificables/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
