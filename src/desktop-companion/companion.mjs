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

  const initialState = options.initialState ?? "reposo";
  if (!COMPANION_STATES.includes(initialState)) {
    throw new Error(`initialState no válido: ${initialState}`);
  }
  let state = initialState;
  let appearanceProgress = initialState === "aparicion" ? 0 : 1;
  const visualIdentityStatus = VISUAL_IDENTITY_PENDING;
  const position = createPositionManager(options);
  const bubbles = createBubblePolicy(options.bubbles);
  const notifications = createProactiveNotificationQueue(options.notifications);
  const history = [{ state: initialState, at: Date.now(), event: "init" }];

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
      bubbles.enqueue({
        id: `think-${Date.now()}`,
        kind: "pensamiento",
        text: "…",
        durationMs: bubbles.prefersReducedMotion ? 4000 : 30_000,
      });
      return this.transition("pensamiento", { event: "harness_query_start" });
    },
    beginExecution() {
      if (state === "pensamiento" || state === "ejecucion") {
        return this.transition("ejecucion", { event: "execution_start" });
      }
      return this.transition("ejecucion", { event: "execution_start", force: true });
    },
    presentReply(text, bubbleId = `bubble-${Date.now()}`) {
      let tr = this.transition("respuesta", { event: "harness_reply_ready" });
      if (!tr.ok) {
        tr = this.transition("conversacion", { event: "harness_reply" });
      }
      if (!tr.ok) return tr;
      bubbles.dismissActive();
      bubbles.enqueue({ id: bubbleId, kind: "dialogo", text });
      const conv = this.transition("conversacion", { event: "harness_reply_visible" });
      return { ...conv, bubbleId, from: tr.from };
    },
    showCuriosity(text, bubbleId = `curiosity-${Date.now()}`) {
      const tr = this.transition("curiosidad", { event: "ambient_curiosity" });
      if (!tr.ok) return tr;
      bubbles.enqueue({ id: bubbleId, kind: "curiosidad", text: String(text ?? ""), durationMs: 8000 });
      return { ...tr, bubbleId };
    },
    receiveDocument(meta = {}) {
      const tr = this.transition("recepcion_documento", { event: "document_received" });
      if (!tr.ok) return tr;
      const label = meta.label ?? meta.name ?? "documento";
      bubbles.enqueue({
        id: `doc-${Date.now()}`,
        kind: "documento",
        text: `Recibido (datos no fiables hasta revisión): ${label}`,
        durationMs: 12_000,
      });
      return { ...tr, document: { label, sizeBytes: meta.sizeBytes ?? null, mime: meta.mime ?? null } };
    },
    beginAppearance() {
      appearanceProgress = 0;
      return this.transition("aparicion", { event: "appearance_start", force: true });
    },
    /**
     * Avanza la aparición desde la casita (0–1). Al completar → reposo.
     */
    tickAppearance(delta = 0.12) {
      if (state !== "aparicion") return { ok: false, reason: "not_in_aparicion", state, progress: appearanceProgress };
      appearanceProgress = Math.min(1, appearanceProgress + (bubbles.prefersReducedMotion ? 1 : delta));
      if (appearanceProgress >= 1) {
        const tr = this.transition("reposo", { event: "appearance_complete" });
        return { ok: true, progress: 1, done: true, transition: tr };
      }
      return { ok: true, progress: appearanceProgress, done: false, transition: null };
    },
    getAppearanceProgress() {
      return appearanceProgress;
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
      if (state === "pensamiento" || state === "ejecucion") {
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
      bubbles.setSilentMode(true);
      if (state === "notificacion") return this.transition("reposo", { event: "silence" });
      return { ok: true, from: state };
    },
    clearSilentMode() {
      bubbles.setSilentMode(false);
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
      const bubble = bubbles.active();
      const compact = bubble ? bubbles.compactPreview(bubble.text) : null;
      return {
        state,
        visualIdentityStatus,
        appearanceProgress,
        position: position.getPosition(),
        homeAnchor: position.getHomeAnchor(),
        bubble,
        bubbleCompact: compact,
        bubbleDetailExpanded: bubbles.isDetailExpanded(),
        silentMode: bubbles.silentMode,
        notificationQueueSize: notifications.size(),
        prefersReducedMotion: bubbles.prefersReducedMotion,
      };
    },
  };
}