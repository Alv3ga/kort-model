import { wrapUntrustedData } from "../../security/untrusted-data.mjs";

const WORK_MARKERS = ["empresa-demo.kort", "empresa-demo"];
const URGENT_LABELS = ["importante", "urgente"];

/**
 * Clasificación determinista (sin tokens LLM).
 */
export function classifyThread(thread, accountEmail, now = new Date()) {
  const last = thread.messages[thread.messages.length - 1];
  const wrapped = wrapUntrustedData(`gmail:${thread.id}`, last.body ?? "");
  const context = thread.context === "professional" || thread.context === "personal"
    ? thread.context
    : inferContext(thread, accountEmail);

  let priority = "normal";
  if (thread.labels?.some(l => URGENT_LABELS.includes(l)) || last.important) priority = "urgent";
  else if (!last.read && context === "professional") priority = "high";
  else if (!last.read) priority = "normal";
  else priority = "low";

  const category = thread.labels?.[0] ?? (context === "professional" ? "trabajo" : "personal");
  const pendingReply = isPendingReply(thread, accountEmail, now);

  return {
    threadId: thread.id,
    messageId: last.id,
    context,
    priority,
    category,
    important: Boolean(last.important || priority === "urgent"),
    pendingReply,
    subject: thread.subject,
    untrustedBody: wrapped
  };
}

function inferContext(thread, accountEmail) {
  const external = thread.participants.filter(p => p !== accountEmail);
  if (thread.projectTag) return "professional";
  if (external.some(p => WORK_MARKERS.some(d => p.includes(d)))) {
    return "professional";
  }
  return "personal";
}

export function isPendingReply(thread, accountEmail, now, replyWindowDays = 5) {
  const last = thread.messages[thread.messages.length - 1];
  if (last.from === accountEmail) return false;
  const ageMs = now.getTime() - new Date(last.date).getTime();
  const windowMs = replyWindowDays * 24 * 60 * 60 * 1000;
  return ageMs >= 0 && ageMs <= windowMs && !last.read;
}

export function detectUnansweredConversations(threads, accountEmail, options = {}) {
  const now = options.now ?? new Date();
  const replyWindowDays = options.replyWindowDays ?? 5;
  return threads.filter(t => isPendingReply(t, accountEmail, now, replyWindowDays));
}