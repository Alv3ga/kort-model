import { COMPANION_STATES, VISUAL_IDENTITY_PENDING } from "./constants.mjs";
import { isValidTransition } from "./transitions.mjs";
import { createPositionManager } from "./position.mjs";
import { createBubblePolicy } from "./bubbles.mjs";
import { createProactiveNotificationQueue, mapHarnessEventToNotification } from "./notifications.mjs";

/**
 * Máquina de estados del compañero flotante (motor agnóstico de shell Windows / WebView).
 */
export function createDesktopCompanion(options = {}) {
  if (options.visualIdentityStatus && options.visualIdentityStatus !== VISUAL_IDENTITY_PENDING) {
    throw new Error("La identidad visual debe permanecer en PENDING_HUMAN_APPROVAL hasta aprobación humana.");
  }

  let state = "reposo";
  const visualIdentityStatus = VISUAL_IDENTITY_PENDING;
  const position = createPositionManager(options);
  const bubbles = createBubblePolicy(options.bubbles);
  const notifications = createProactiveNotificationQueue(options.notifications);
  const history = [{ state: "reposo", at: Date.now(), event: "init" }];

  function record(next, event) {
    history.push({ state: next, at: Date.now(), event });
  }

  function assertVisualAssetAllowed(assetKind) {
    if (visualIdentityStatus !== VISUAL_IDENTITY_PENDING) return true;
    throw new Error(
      `Asset visual "${assetKind}" bloqueado: visualIdentityStatus=${visualIdentityStatus}`,
    );
  }

  return {
    getState: () => state,
    get visualIdentityStatus() {
      return visualIdentityStatus;
    },
    getHistory: () => history.map((h) => ({ ...h })),
    get position() {
      return position;
    },
    get bubbles() {
      return bubbles;
    },
    get notifications() {
      return notifications;
    },
    assertVisualAssetAllowed,
    /**
     * @param {string} next
     * @param {{ event?: string, force?: boolean }} [meta]
     */
    transition(next, meta = {}) {
      if (!COMPANION_STATES.includes(next)) {
        return { ok: false, reason: "unknown_state", from: state, to: next };
      }
      if (state === next) return { ok: true, from: state, to: next, noop: true };
      if (!meta.force && !isValidTransition(state, next)) {
        return { ok: false, reason: "invalid_transition", from: state, to: next };
      }
      const from = state;
      state = next;
      record(next, meta.event ?? `transition:${from}->${next}`);
      return { ok: true, from, to: next };
    },
    onUserAttention() {
      if (state === "reposo" || state === "notificacion") return this.transition("escucha", { event: "user_attention" });
      if (state === "conversacion") return this.transition("escucha", { event: "user_continue" });
      return { ok: false, reason: "not_applicable", from: state };
    },
    beginThinking() {
      return this.transition("pensamiento", { event: "harness_query_start" });
    },
    presentReply(text, bubbleId = `bubble-${Date.now()}`) {
      const tr = this.transition("conversacion", { event: "harness_reply" });
      if (!tr.ok) return tr;
      bubbles.enqueue({ id: bubbleId, kind: "dialogo", text });
      return { ...tr, bubbleId };
    },
    dismissConversation() {
      bubbles.dismissActive();
      return this.transition("regreso", { event: "dismiss_conversation" });
    },
    tickReturnHome(options) {
      if (state !== "regreso") return { ok: false, reason: "not_in_regreso", state };
      const step = position.stepReturnHome({
        stepPx: options?.stepPx,
        reducedMotion: bubbles.prefersReducedMotion,
      });
      if (step.done) {
        const tr = this.transition("reposo", { event: "arrived_home" });
        return { ok: true, ...step, transition: tr };
      }
      return { ok: true, ...step, transition: null };
    },
    /** Evento del harness local → cola; puede disparar estado notificacion si procede. */
    ingestHarnessEvent(harnessEvent, now = Date.now()) {
      const mapped = mapHarnessEventToNotification(harnessEvent);
      notifications.enqueue(mapped);
      if (state === "pensamiento") {
        return {
          queued: true,
          displayed: false,
          reason: "thinking_interrupt_blocked",
          queueSize: notifications.size(),
        };
      }
      const display = notifications.popForDisplay(now);
      if (!display || display.suppressed) {
        return { queued: true, displayed: false, display };
      }
      const tr = this.transition("notificacion", { event: `proactive:${display.item.id}` });
      if (!tr.ok) return { queued: true, displayed: false, transition: tr };
      bubbles.enqueue({
        id: `notify-${display.item.id}`,
        kind: "aviso",
        text: display.item.title ? `${display.item.title}: ${display.item.body}` : display.item.body,
        durationMs: bubbles.prefersReducedMotion ? 5000 : 10_000,
      });
      return { queued: true, displayed: true, item: display.item, transition: tr };
    },
    silenceNotifications(untilMs) {
      notifications.silence(untilMs);
      if (state === "notificacion") return this.transition("reposo", { event: "silence" });
      return { ok: true, from: state };
    },
    snoozeNotifications(untilMs) {
      notifications.snooze(untilMs);
      if (state === "notificacion") return this.transition("regreso", { event: "snooze" });
      return { ok: true, from: state };
    },
    openNotificationForConversation() {
      return this.transition("conversacion", { event: "open_notification" });
    },
    exportSnapshot() {
      return {
        state,
        visualIdentityStatus,
        position: position.getPosition(),
        homeAnchor: position.getHomeAnchor(),
        bubble: bubbles.active(),
        notificationQueueSize: notifications.size(),
        prefersReducedMotion: bubbles.prefersReducedMotion,
      };
    },
  };
}