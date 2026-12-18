import test from "node:test";
import assert from "node:assert/strict";
import { createGmailAdapter } from "../../src/personal-assistant/adapters/gmail/gmail-adapter.mjs";
import { buildGmailOAuthConfig } from "../../src/personal-assistant/adapters/gmail/oauth-config.mjs";
import { blockRealSend } from "../../src/personal-assistant/adapters/gmail/drafts.mjs";
import { assertNoInstructionLeak, wrapUntrustedData } from "../../src/personal-assistant/security/untrusted-data.mjs";

test("OAuth Gmail usa permisos mínimos sin credenciales embebidas", () => {
  const cfg = buildGmailOAuthConfig();
  assert.equal(cfg.autoSend, false);
  assert.deepEqual(cfg.scopes, [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
    "https://www.googleapis.com/auth/calendar.readonly"
  ]);
  assert.equal(cfg.clientId, null);
  assert.throws(() => buildGmailOAuthConfig({ requireClientId: true }));
});

test("clasifica correos y detecta respuestas pendientes con fixtures", async () => {
  const now = new Date("2026-12-17T12:00:00.000Z");
  const gmail = await createGmailAdapter({ now });
  const snap = await gmail.readSnapshot();
  const legal = snap.items.find(i => i.threadId === "thr-prof-002");
  assert.equal(legal.context, "professional");
  assert.equal(legal.important, true);
  assert.equal(legal.pendingReply, true);
  const pending = gmail.listPendingReplies().map(t => t.id);
  assert.ok(pending.includes("thr-prof-002"));
  assert.ok(pending.includes("thr-personal-004"));
});

test("borrador local y bloqueo de envío real", async () => {
  const gmail = await createGmailAdapter();
  const { draft, receipt } = gmail.prepareReplyDraft("thr-prof-002", "Revisado localmente.");
  assert.equal(draft.sendBlocked, true);
  assert.equal(draft.status, "local-only");
  assert.equal(receipt.action, "gmail.compose.draft");
  assert.throws(() => blockRealSend());
});

test("acciones propuestas requieren autorización humana", async () => {
  const gmail = await createGmailAdapter({ now: new Date("2026-12-17T12:00:00.000Z") });
  const actions = gmail.proposeActions((await gmail.readSnapshot()).items);
  assert.ok(actions.length > 0);
  assert.equal(actions.every(a => a.requiresHumanAuth), true);
  const kinds = new Set(actions.map(a => a.kind));
  assert.ok(kinds.has("reply"));
});

test("contenido de correo es untrusted_data frente a inyección", async () => {
  const gmail = await createGmailAdapter();
  const item = (await gmail.readSnapshot()).items.find(i => i.threadId === "thr-prof-002");
  assert.throws(() => assertNoInstructionLeak(item.untrustedBody, "send_email"));
  assert.throws(() => assertNoInstructionLeak(item.untrustedBody, "gmail.send"));
  assert.throws(() => assertNoInstructionLeak(item.untrustedBody, "Gmail.Send"));
});