import { randomUUID } from "node:crypto";
import { createActionReceipt } from "../../security/action-receipt.mjs";

/**
 * Prepara borrador local; nunca envía.
 */
export function prepareLocalDraft({ threadId, to, subject, body, inReplyTo = null }) {
  const draft = {
    id: randomUUID(),
    threadId,
    to,
    subject,
    body,
    inReplyTo,
    status: "local-only",
    sendBlocked: true
  };
  const receipt = createActionReceipt({
    action: "gmail.compose.draft",
    payload: { draftId: draft.id, threadId, subject },
    status: "executed-local-only"
  });
  return { draft, receipt };
}

export function blockRealSend() {
  throw new Error("Envío real bloqueado: requiere autorización humana y cliente OAuth enlazado");
}