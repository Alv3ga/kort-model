import { importKort } from "./kort-runtime-resolver.mjs";
import { resolveAlertLevel } from "./progressive-alerts.mjs";

const { createDesktopCompanion } = await importKort("src/desktop-companion/index.mjs");
const { isValidTransition } = await importKort("src/desktop-companion/transitions.mjs");

/**
 * Puente entre el motor desktop-companion, el cliente loopback de Kort y la UI.
 */
export function createCompanionController(options = {}) {
  const now = options.now ?? (() => Date.now());
  const companion = options.companion ?? createDesktopCompanion(options.companionOptions ?? {});
  const kort = options.kortClient ?? null;
  const unifiedBridge = options.unifiedBridge ?? null;
  const flushIntervalMs = options.flushIntervalMs ?? 30_000;
  const getLanguage = options.getLanguage ?? (() => "es");
  const onBeforeSend = options.onBeforeSend ?? null;
  const onAfterSend = options.onAfterSend ?? null;

  let lastQueueFlush = -Infinity;
  let sendInFlight = false;
  let trackedMission = null;
  let lastMissionSig = "";

  function pendingNotificationPeek() {
    return companion.notifications.peek();
  }

  function buildView(extra = {}) {
    const bubble = companion.bubbles.active();
    const state = companion.getState();
    const compact = bubble ? companion.bubbles.compactPreview(bubble.text) : null;
    return {
      state,
      uiStateLabel: state === "regreso" ? "retirada" : state,
      visualIdentityStatus: companion.visualIdentityStatus,
      appearanceProgress: companion.getAppearanceProgress(),
      position: companion.position.getPosition(),
      homeAnchor: companion.position.getHomeAnchor(),
      atHome: companion.position.isAtHome(),
      bubble,
      bubbleCompact: compact,
      bubbleDetailExpanded: companion.bubbles.isDetailExpanded(),
      silentMode: companion.bubbles.silentMode,
      alertLevel: resolveAlertLevel({
        state,
        pendingNotification: pendingNotificationPeek(),
        bubbleKind: bubble?.kind,
      }),
      notificationQueueSize: companion.notifications.size(),
      mission: trackedMission,
      ...extra,
    };
  }

  function updateTrackedMission(m) {
    if (!m) return;
    trackedMission = m;
    lastMissionSig = `${m.missionId}:${m.state}:${m.folRunId ?? ""}:${m.ackId ?? ""}`;
  }

  let viewExtras = {};

  return {
    companion,
    getView: () => buildView(viewExtras),
    setViewExtras(extras) {
      viewExtras = { ...viewExtras, ...extras };
    },
    startEntryAppearance() {
      if (companion.getState() === "reposo" && companion.position.isAtHome()) {
        companion.beginAppearance();
      }
      return companion.getAppearanceProgress();
    },
    tickAppearance(delta) {
      return companion.tickAppearance(delta);
    },
    toggleBubbleDetail() {
      const expanded = companion.bubbles.toggleDetailExpanded();
      return { expanded };
    },
    receiveDocument(meta) {
      return companion.receiveDocument(meta);
    },
    exportSnapshot() {
      return { ...companion.exportSnapshot(), alertLevel: buildView().alertLevel };
    },
    onDragStart() {
      companion.position.setDragging(true);
      return { ok: true };
    },
    onDragDelta(dx, dy) {
      if (!companion.position.isDragging()) return { ok: false, reason: "not_dragging" };
      const pos = companion.position.moveBy(dx, dy);
      return { ok: true, position: pos };
    },
    onDragEnd() {
      companion.position.setDragging(false);
      return { ok: true, position: companion.position.getPosition() };
    },
    returnHome() {
      if (companion.position.isAtHome() && companion.getState() === "reposo") {
        return { ok: true, already: true };
      }
      const state = companion.getState();
      if (state === "conversacion" || state === "notificacion") {
        companion.dismissConversation();
      } else if (!isValidTransition(companion.getState(), "regreso")) {
        companion.transition("escucha", { event: "return_home_prep" });
        companion.transition("regreso", { event: "user_return_home" });
      } else {
        companion.transition("regreso", { event: "user_return_home" });
      }
      const tr = companion.getState() === "regreso" ? { ok: true } : { ok: false, reason: "regreso_failed" };
      return { ok: tr.ok, transition: tr };
    },
    tickMotion(stepPx = 24) {
      if (companion.getState() === "regreso") {
        return companion.tickReturnHome({ stepPx });
      }
      if (companion.getState() === "reposo" && !companion.position.isAtHome()) {
        const step = companion.position.stepReturnHome({
          stepPx,
          reducedMotion: companion.bubbles.prefersReducedMotion,
        });
        if (step.done) return { ok: true, ...step, transition: null };
        return { ok: true, ...step, transition: null };
      }
      return { ok: false, reason: "not_in_regreso" };
    },
    tryDisplayNextNotification(at = now()) {
      if (companion.getState() === "pensamiento" || companion.getState() === "ejecucion") {
        return { displayed: false, reason: "thinking_interrupt_blocked" };
      }
      const display = companion.notifications.popForDisplay(at);
      if (!display) return { displayed: false, reason: "empty" };
      if (display.suppressed) return { displayed: false, display };
      const tr = companion.transition("notificacion", { event: `proactive:${display.item.id}` });
      if (!tr.ok) return { displayed: false, transition: tr };
      companion.bubbles.enqueue({
        id: `notify-${display.item.id}`,
        kind: "aviso",
        text: display.item.title ? `${display.item.title}: ${display.item.body}` : display.item.body,
        durationMs: companion.bubbles.prefersReducedMotion ? 5000 : 10_000,
      });
      return { displayed: true, item: display.item, transition: tr };
    },
    /** Procesa cola de avisos ya encolados (rate limit / anti-spam del motor). */
    tickProactiveQueue(at = now()) {
      if (companion.getState() === "pensamiento" || companion.getState() === "ejecucion") {
        return { flushed: false, reason: "thinking_interrupt_blocked" };
      }
      if (at - lastQueueFlush < flushIntervalMs && companion.getState() !== "reposo") {
        return { flushed: false, reason: "interval" };
      }
      const shown = this.tryDisplayNextNotification(at);
      if (shown.displayed) lastQueueFlush = at;
      return { flushed: shown.displayed, ...shown };
    },
    async refreshPersonalAlerts() {
      if (!unifiedBridge) return { ok: false, reason: "no_unified_bridge" };
      const result = await unifiedBridge.refreshAndEnqueue(companion);
      return { ok: true, ...result };
    },
    isSendInFlight() {
      return sendInFlight;
    },
    async sendQuickReply(text, meta = {}) {
      const trimmed = String(text ?? "").trim();
      if (!trimmed) return { ok: false, reason: "empty" };
      if (sendInFlight) return { ok: false, reason: "send_in_flight" };
      sendInFlight = true;
      companion.bubbles.dismissActive();
      onBeforeSend?.();
      companion.onUserAttention();
      const think = companion.beginThinking();
      if (!think.ok) {
        sendInFlight = false;
        onAfterSend?.();
        return { ok: false, reason: "thinking_blocked", think };
      }
      companion.beginExecution();
      onBeforeSend?.();
      if (unifiedBridge) {
        const personalTurn = await unifiedBridge.handlePersonalDesktopText(trimmed);
        if (personalTurn) {
          const snoozeUntil = personalTurn.effect?.snoozeUntil;
          if (typeof snoozeUntil === "number" && snoozeUntil > 0) {
            companion.snoozeNotifications(snoozeUntil);
          }
          companion.presentReply(personalTurn.texto);
          sendInFlight = false;
          onAfterSend?.();
          return { ok: personalTurn.ok, personal: true, ...personalTurn };
        }
      }
      if (!kort) {
        const offline =
          "Servicio de conversación local no conectado. Arranca `node scripts/kort.mjs --serve` en este equipo.";
        companion.presentReply(offline);
        sendInFlight = false;
        onAfterSend?.();
        return { ok: true, offline: true, texto: offline };
      }
      let turn;
      try {
        const lang = getLanguage();
        turn = await kort.conversar(trimmed, { language: lang, idioma: lang });
      } catch {
        const msg = "No he podido hablar con el núcleo local. Comprueba que el servicio loopback está activo.";
        companion.presentReply(msg);
        sendInFlight = false;
        onAfterSend?.();
        return { ok: false, reason: "kort_unreachable", texto: msg };
      }
      if (turn.fallo) {
        companion.presentReply(turn.texto ?? "Consulta local fallida.");
        sendInFlight = false;
        onAfterSend?.();
        return { ok: true, fallo: true, turn };
      }
      if (turn.mision) {
        updateTrackedMission(turn.mision);
      }
      companion.presentReply(turn.texto);
      sendInFlight = false;
      onAfterSend?.();
      return { ok: true, turn };
    },
    async approvePendingMission(missionId = null) {
      if (!kort?.approveMission) {
        return { ok: false, reason: "no_kort_client" };
      }
      const targetId = missionId ?? trackedMission?.missionId ?? null;
      const res = await kort.approveMission(targetId, "Alberto (Kort Desktop)");
      if (res.mision) updateTrackedMission(res.mision);
      if (res.texto) {
        if (companion.getState() === "reposo") companion.onUserAttention();
        companion.presentReply(res.texto);
      }
      onAfterSend?.();
      return res;
    },
    async cancelPendingMission(missionId = null) {
      if (!kort?.cancelMission) {
        return { ok: false, reason: "no_kort_client" };
      }
      const targetId = missionId ?? trackedMission?.missionId ?? null;
      const res = await kort.cancelMission(targetId);
      if (res.mision) updateTrackedMission(res.mision);
      if (res.texto) {
        if (companion.getState() === "reposo") companion.onUserAttention();
        companion.presentReply(res.texto);
      }
      onAfterSend?.();
      return res;
    },
    async pollMissionUpdates() {
      if (!kort?.getMissions) return { updated: false, mission: trackedMission };
      const snap = await kort.getMissions();
      if (!snap.ok) return { updated: false, mission: trackedMission };
      const candidate =
        (trackedMission?.missionId
          ? snap.missions?.find((m) => m.missionId === trackedMission.missionId)
          : null) ??
        snap.active ??
        snap.latest ??
        null;
      if (!candidate) return { updated: false, mission: trackedMission };
      const sig = `${candidate.missionId}:${candidate.state}:${candidate.folRunId ?? ""}:${candidate.ackId ?? ""}`;
      if (sig === lastMissionSig) {
        return { updated: false, mission: trackedMission };
      }
      trackedMission = candidate;
      lastMissionSig = sig;
      if (candidate.displayText) {
        if (companion.getState() === "reposo") companion.onUserAttention();
        companion.presentReply(candidate.displayText);
      }
      onAfterSend?.();
      return { updated: true, mission: candidate };
    },
    hasActiveMission() {
      return Boolean(trackedMission && (trackedMission.inProgress || trackedMission.awaitingApproval));
    },
    ingestHarnessEvent(event, at = now()) {
      return companion.ingestHarnessEvent(event, at);
    },
    dismissUi() {
      const state = companion.getState();
      if (state === "conversacion") return companion.dismissConversation();
      if (state === "notificacion") return companion.silenceNotifications(now() + 9_999_999);
      return { ok: false, reason: "not_applicable", from: state };
    },
    silenceNotifications(untilMs) {
      return companion.silenceNotifications(untilMs ?? now() + 60_000);
    },
    snoozeNotifications(untilMs) {
      return companion.snoozeNotifications(untilMs ?? now() + 120_000);
    },
    clearSilentMode() {
      return companion.clearSilentMode();
    },
  };
}