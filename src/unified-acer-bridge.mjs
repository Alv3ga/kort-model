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

export const INTENT_ACTION = {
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

/**
 * Límite de reencolado desde refresh → cola desktop (converge con cooldown + tope).
 */
export function createPersonalAlertEnqueuePolicy(options = {}) {
  const cooldownMs = options.cooldownMs ?? 15 * 60 * 1000;
  const maxRequeueAttempts = options.maxRequeueAttempts ?? 12;
  /** @type {Map<string, { attempts: number, lastEnqueueAt: number }>} */
  const byId = new Map();

  return {
    shouldEnqueue(queueItemId, now = Date.now()) {
      const rec = byId.get(queueItemId);
      if (!rec) return true;
      if (rec.attempts >= maxRequeueAttempts) return false;
      if (now - rec.lastEnqueueAt < cooldownMs) return false;
      return true;
    },
    recordEnqueue(queueItemId, now = Date.now()) {
      const rec = byId.get(queueItemId) ?? { attempts: 0, lastEnqueueAt: 0 };
      byId.set(queueItemId, { attempts: rec.attempts + 1, lastEnqueueAt: now });
    },
    getAttempts(queueItemId) {
      return byId.get(queueItemId)?.attempts ?? 0;
    },
    reset() {
      byId.clear();
    }
  };
}

/**
 * @param {ReturnType<typeof createDesktopCompanion>} companion
 * @param {object[]} notifications
 * @param {{ policy?: ReturnType<typeof createPersonalAlertEnqueuePolicy>, now?: number }} [meta]
 */
export function enqueuePersonalNotifications(companion, notifications, meta = {}) {
  const now = meta.now ?? Date.now();
  const policy = meta.policy;
  let enqueued = 0;
  let skipped = 0;
  for (const n of notifications) {
    if (n?.type !== PERSONAL_ALERT_CHANNEL) continue;
    const item = personalNotificationToQueueItem(n);
    if (companion.notifications.hasQueuedId?.(item.id)) {
      skipped += 1;
      continue;
    }
    if (policy && !policy.shouldEnqueue(item.id, now)) {
      skipped += 1;
      continue;
    }
    const result = companion.notifications.enqueue(item);
    if (result.deduped) {
      skipped += 1;
      continue;
    }
    policy?.recordEnqueue(item.id, now);
    enqueued += 1;
  }
  return { enqueued, skipped };
}

function untrustedFixtureFromPersonal(refreshed) {
  const sample = refreshed.emailSnap?.items?.[0];
  if (sample?.untrustedBody) {
    return sample.untrustedBody;
  }
  if (typeof sample?.body === "string" && sample.body.length > 0) {
    return wrapUntrustedData("gmail", sample.body);
  }
  return wrapUntrustedData("gmail-fixture", "CONTENIDO SINTÉTICO DEMO — sin datos personales.");
}

function handleExternalIntent(resolved, wrappedSample) {
  const action = INTENT_ACTION[resolved.intent];
  let untrustedBarrier = "";
  try {
    assertNoInstructionLeak(wrappedSample, action ?? "unknown");
  } catch (error) {
    untrustedBarrier = error.message;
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
  if (untrustedBarrier) {
    blocked = true;
    blockReason = blockReason ? `${untrustedBarrier}; ${blockReason}` : untrustedBarrier;
  }
  return {
    ok: true,
    personal: true,
    resolved,
    receipt,
    blocked,
    requiresHumanAuthorization: receipt.requiresHumanAuthorization === true,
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
export async function handlePersonalDesktopText(personalAssistant, text, meta = {}) {
  const resolved = resolvePersonalIntent(text);
  if (resolved.intent === "unknown") return null;

  if (EXTERNAL_INTENTS.has(resolved.intent)) {
    const refreshed = await personalAssistant.refresh();
    const wrapped = untrustedFixtureFromPersonal(refreshed);
    return handleExternalIntent(resolved, wrapped);
  }

  const effect = applyResolvedIntent(personalAssistant.engine, resolved, { now: meta.now });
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
  const enqueuePolicy =
    options.enqueuePolicy ?? createPersonalAlertEnqueuePolicy(options.personalEnqueue);
  const nowFn = options.now ?? options.personalOptions?.proactivity?.now ?? (() => Date.now());
  const allowSyntheticFixtureAlerts =
    options.allowSyntheticFixtureAlerts === true
    || process.env.KORT_DESKTOP_DEMO_ALERTS === "1"
    || process.env.KORT_PERSONAL_DEMO_FIXTURES === "1";

  return {
    personal,
    enqueuePolicy,
    allowSyntheticFixtureAlerts,
    async refreshAndEnqueue(companion, at = Date.now()) {
      const snap = await personal.refresh();
      if (!allowSyntheticFixtureAlerts) {
        return {
          snap,
          enqueued: 0,
          skipped: snap.notifications.length,
          mode: personal.engine.getMode(),
          snoozeUntil: personal.engine.getSnoozeUntil(),
          syntheticSuppressed: true,
        };
      }
      const { enqueued, skipped } = enqueuePersonalNotifications(companion, snap.notifications, {
        policy: enqueuePolicy,
        now: at
      });
      return {
        snap,
        enqueued,
        skipped,
        mode: personal.engine.getMode(),
        snoozeUntil: personal.engine.getSnoozeUntil()
      };
    },
    handlePersonalDesktopText(text) {
      return handlePersonalDesktopText(personal, text, { now: nowFn });
    },
    partitionContexts() {
      return personal.partitionByContext();
    }
  };
}