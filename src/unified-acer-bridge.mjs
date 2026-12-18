import { createPersonalAssistant } from "./personal-assistant/index.mjs";
import { applyResolvedIntent, resolvePersonalIntent } from "./personal-assistant/desktop-bridge/nl-resolver.mjs";
import {
  assertExternalMutationAllowed,
  createActionReceipt,
  verifyActionReceipt
} from "./personal-assistant/security/action-receipt.mjs";
import { assertNoInstructionLeak, wrapUntrustedData } from "./personal-assistant/security/untrusted-data.mjs";

export const PERSONAL_ALERT_CHANNEL = "kort.personal.alert";

const EXTERNAL_INTENTS = new Set([
  "accept_draft",
  "create_task",
  "reserve_calendar_block",
  "remind"
]);

const INTENT_ACTION = {
  accept_draft: "gmail.send",
  create_task: "calendar.insert",
  reserve_calendar_block: "calendar.insert",
  remind: "calendar.insert"
};

/** Mapea prioridad del asistente personal → cola desktop-companion. */
export function personalPriorityToCompanion(priority) {
  switch (priority) {
    case "urgent":
      return "critica";
    case "high":
      return "alta";
    case "low":
      return "baja";
    default:
      return "normal";
  }
}

/** Convierte emisión `kort.personal.alert` a ítem de cola del compañero. */
export function personalNotificationToQueueItem(notification) {
  if (notification?.type !== PERSONAL_ALERT_CHANNEL) {
    throw new Error("Notificación no es kort.personal.alert");
  }
  const alert = notification.alert ?? {};
  const display = notification.display ?? {};
  const stableId = alert.sourceId ?? alert.kind ?? "alert";
  return {
    id: `personal-${stableId}`,
    priority: personalPriorityToCompanion(alert.priority),
    title: display.title ?? "Asistente personal",
    body: display.body ?? alert.summary ?? "",
    source: PERSONAL_ALERT_CHANNEL
  };
}

export function enqueuePersonalNotifications(companion, notifications) {
  let enqueued = 0;
  for (const n of notifications) {
    if (n?.type !== PERSONAL_ALERT_CHANNEL) continue;
    companion.notifications.enqueue(personalNotificationToQueueItem(n));
    enqueued += 1;
  }
  return enqueued;
}

function untrustedFixtureFromPersonal(refreshed) {
  const sample = refreshed.emailSnap?.items?.[0];
  if (!sample?.body) {
    return wrapUntrustedData("gmail-fixture", "CONTENIDO SINTÉTICO DEMO — sin datos personales.");
  }
  return wrapUntrustedData("gmail", sample.body);
}

function handleExternalIntent(resolved, wrappedSample) {
  const action = INTENT_ACTION[resolved.intent];
  try {
    assertNoInstructionLeak(wrappedSample, action ?? "unknown");
  } catch (error) {
    return {
      ok: true,
      personal: true,
      resolved,
      blocked: true,
      untrustedBarrier: true,
      texto:
        `Bloqueo untrusted_data: el contenido externo no puede autorizar ${action ?? resolved.intent}. ` +
        `${error.message}. Requiere autorización humana explícita fuera del cuerpo del correo.`
    };
  }
  const receipt = createActionReceipt({
    action,
    payload: { intent: resolved.intent, untrusted: true }
  });
  if (!verifyActionReceipt(receipt)) {
    throw new Error("Recibo personal corrupto");
  }
  let blocked = true;
  let blockReason = "";
  try {
    assertExternalMutationAllowed(receipt);
    blocked = false;
  } catch (error) {
    blockReason = error.message;
  }
  return {
    ok: true,
    personal: true,
    resolved,
    receipt,
    blocked,
    texto: blocked
      ? `Acción ${resolved.intent} registrada en recibo local (${receipt.id.slice(0, 8)}…). ` +
        `Bloqueo fail-closed: ${blockReason}. Requiere autorización humana explícita antes de cualquier mutación real.`
      : "Acción autorizada localmente (solo fixtures sintéticas)."
  };
}

/**
 * Maneja intents personales del hilo Desktop antes del núcleo loopback.
 * @returns {Promise<null | object>} null si debe delegarse a conversación Kort.
 */
export async function handlePersonalDesktopText(personalAssistant, text) {
  const resolved = resolvePersonalIntent(text);
  if (resolved.intent === "unknown") return null;

  if (EXTERNAL_INTENTS.has(resolved.intent)) {
    const refreshed = await personalAssistant.refresh();
    const wrapped = untrustedFixtureFromPersonal(refreshed);
    return handleExternalIntent(resolved, wrapped);
  }

  const effect = applyResolvedIntent(personalAssistant.engine, resolved);
  return {
    ok: effect.ok,
    personal: true,
    resolved,
    effect,
    texto: effect.message
  };
}

/**
 * Ensambla personal + sincronización de avisos con el compañor (un solo núcleo Kort).
 */
export async function createUnifiedAcerBridge(options = {}) {
  const personal = options.personal ?? (await createPersonalAssistant(options.personalOptions));

  return {
    personal,
    async refreshAndEnqueue(companion) {
      const snap = await personal.refresh();
      const count = enqueuePersonalNotifications(companion, snap.notifications);
      return { snap, enqueued: count, mode: personal.engine.getMode() };
    },
    handlePersonalDesktopText(text) {
      return handlePersonalDesktopText(personal, text);
    },
    partitionContexts() {
      return personal.partitionByContext();
    }
  };
}