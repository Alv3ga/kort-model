import { createHash } from "node:crypto";
import { wrapUntrustedData } from "../../security/untrusted-data.mjs";
import { createGoogleTokenClient } from "../../oauth/google-token-client.mjs";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

function decodeBase64Url(data) {
  const pad = "=".repeat((4 - (data.length % 4)) % 4);
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64").toString("utf8");
}

function receipt(action, detail) {
  const body = { action, detail };
  return { ...body, sha256: createHash("sha256").update(JSON.stringify(body)).digest("hex"), at: new Date().toISOString() };
}

/**
 * Lectura real Gmail API (gmail.readonly) — sin envíos ni compose.
 */
export function createGmailHttpReadonlyClient(options = {}) {
  const tokenClient = createGoogleTokenClient(options);
  const fetchImpl = options.fetch ?? globalThis.fetch;

  async function listMessageSummaries({ maxResults = 20, q = "" } = {}) {
    const url = new URL(`${GMAIL_API}/messages`);
    url.searchParams.set("maxResults", String(maxResults));
    if (q) url.searchParams.set("q", q);
    const res = await tokenClient.authorizedFetch(url);
    if (!res.ok) throw new Error(`Gmail list falló: ${res.status}`);
    const json = await res.json();
    const messages = json.messages ?? [];
    const items = [];
    for (const m of messages.slice(0, maxResults)) {
      const detailRes = await tokenClient.authorizedFetch(
        `${GMAIL_API}/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`
      );
      if (!detailRes.ok) continue;
      const detail = await detailRes.json();
      const headers = detail.payload?.headers ?? [];
      const subject = headers.find(h => h.name === "Subject")?.value ?? "(sin asunto)";
      const from = headers.find(h => h.name === "From")?.value ?? "";
      const snippet = detail.snippet ?? "";
      items.push({
        id: m.id,
        threadId: detail.threadId,
        subject: wrapUntrustedData("gmail:subject", subject),
        from: wrapUntrustedData("gmail:from", from),
        snippet: wrapUntrustedData("gmail:snippet", snippet)
      });
    }
    return {
      source: "gmail-readonly-http",
      fetchedAt: new Date().toISOString(),
      items,
      receipt: receipt("gmail.read.snapshot", { count: items.length })
    };
  }

  async function assertNoComposeScopeInToken() {
    const token = await tokenClient.getAccessToken();
    if (!token) throw new Error("sin token");
    if (options.scopeProbeFetch) {
      const scopes = await options.scopeProbeFetch(token);
      tokenClient.assertReadonlyGoogleScopes(scopes);
    }
    return { ok: true };
  }

  return { listMessageSummaries, assertNoComposeScopeInToken, tokenClient, fetchImpl };
}