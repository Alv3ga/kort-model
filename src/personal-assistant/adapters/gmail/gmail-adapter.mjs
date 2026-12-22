import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyThread, detectUnansweredConversations } from "./classify.mjs";
import { prepareLocalDraft } from "./drafts.mjs";
import { buildGmailOAuthConfig } from "./oauth-config.mjs";

const DEFAULT_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../data/personal-assistant/gmail-fixtures.json"
);

/**
 * @param {object} [options]
 * @param {string} [options.fixturePath]
 * @param {Date} [options.now]
 */
export async function createGmailAdapter(options = {}) {
  const fixturePath = options.fixturePath ?? DEFAULT_FIXTURE;
  const raw = JSON.parse(await readFile(fixturePath, "utf8"));
  const oauth = buildGmailOAuthConfig(options.oauth ?? {});

  /** @type {import('../base.mjs').PersonalSourceAdapter & { kind: 'gmail' }} */
  const adapter = {
    kind: "gmail",
    oauth,
    account: raw.account,
    threads: raw.threads,

    async readSnapshot() {
      const classified = raw.threads.map(t => classifyThread(t, raw.account, options.now ?? new Date()));
      return {
        source: "gmail-fixture",
        fetchedAt: new Date().toISOString(),
        items: classified
      };
    },

    filterByContext(context = "all") {
      const items = raw.threads.map(t => classifyThread(t, raw.account, options.now ?? new Date()));
      if (context === "all") return items;
      return items.filter(i => i.context === context);
    },

    listImportant(classified) {
      return classified.filter(c => c.important || c.priority === "urgent");
    },

    listPendingReplies() {
      return detectUnansweredConversations(raw.threads, raw.account, {
        now: options.now,
        replyWindowDays: options.replyWindowDays ?? 5
      });
    },

    proposeActions(classified) {
      const actions = [];
      for (const item of classified) {
        if (item.pendingReply) {
          actions.push({
            id: randomUUID(),
            kind: "reply",
            context: item.context,
            summary: `Responder: ${item.subject}`,
            payload: { threadId: item.threadId, messageId: item.messageId },
            requiresHumanAuth: true
          });
        }
        if (item.important && item.context === "professional") {
          actions.push({
            id: randomUUID(),
            kind: "remind",
            context: item.context,
            summary: `Recordatorio: ${item.subject}`,
            payload: { threadId: item.threadId },
            requiresHumanAuth: true
          });
        }
      }
      return actions;
    },

    prepareReplyDraft(threadId, body) {
      const thread = raw.threads.find(t => t.id === threadId);
      if (!thread) throw new Error("Hilo no encontrado");
      const last = thread.messages[thread.messages.length - 1];
      return prepareLocalDraft({
        threadId,
        to: [last.from],
        subject: thread.subject.startsWith("Re:") ? thread.subject : `Re: ${thread.subject}`,
        body,
        inReplyTo: last.id
      });
    }
  };

  return adapter;
}

/**
 * Adaptador Gmail con cliente HTTP readonly (modo live). Por defecto del repo: fixtures.
 * @param {object} options
 * @param {'fixture'|'live'} [options.mode]
 */
export async function createGmailAdapterFromConfig(options = {}) {
  if (options.mode === "live") {
    const { createGmailHttpReadonlyClient } = await import("./gmail-http-readonly.mjs");
    const http = createGmailHttpReadonlyClient(options);
    return {
      kind: "gmail",
      mode: "live",
      http,
      threads: [],
      async readSnapshot() {
        return http.listMessageSummaries(options.list ?? {});
      },
      filterByContext() {
        return [];
      },
      listPendingReplies() {
        return [];
      },
      listImportant() {
        return [];
      },
      proposeActions() {
        return [];
      },
      prepareReplyDraft() {
        throw new Error("Borradores live no implementados en readonly HTTP");
      }
    };
  }
  return createGmailAdapter(options);
}