import { registerKortAvatarElement } from "./kort-identity/kort-avatar-element.mjs";
import { normalizeToCanonical } from "./kort-identity/states.mjs";
import { MOTIONS, attachKortMotion, motionAssetUrl, motionState, projectMotion } from "./kort-motion.mjs";
import { createMicSession } from "./mic-session.mjs";

registerKortAvatarElement("kort-avatar");

/** @type {HTMLElement | null} */
let bubbleEl = null;
/** @type {HTMLElement | null} */
let bubbleTextEl = null;
/** @type {HTMLElement | null} */
let bubbleExpandEl = null;
/** @type {HTMLElement | null} */
let missionActionsEl = null;
/** @type {HTMLElement | null} */
let missionApproveEl = null;
/** @type {HTMLElement | null} */
let missionCancelEl = null;
/** @type {HTMLElement | null} */
let missionProgressEl = null;
/** @type {HTMLFormElement | null} */
let formEl = null;
/** @type {HTMLInputElement | null} */
let inputEl = null;
/** @type {HTMLElement | null} */
let stateLabel = null;
/** @type {HTMLElement | null} */
let alertChip = null;
/** @type {HTMLElement | null} */
let avatarEl = null;
/** @type {HTMLImageElement | null} */
let avatarSpriteEl = null;
/** @type {HTMLElement | null} */
let kortAvatarEl = null;
/** @type {HTMLElement | null} */
let avatarTagEl = null;
/** @type {HTMLElement | null} */
let casitaEl = null;
/** @type {HTMLElement | null} */
let appEl = null;
/** @type {HTMLElement | null} */
let pttEl = null;
/** @type {HTMLElement | null} */
let silentEl = null;

const SPRITE_ID_TO_STATE = Object.freeze({
  sprite_reposo: "reposo",
  sprite_escucha: "escucha",
  sprite_pensamiento: "pensamiento",
  sprite_ejecucion: "ejecucion",
  sprite_respuesta: "respuesta",
  sprite_curiosidad: "curiosidad",
  sprite_documento: "recepcion_documento",
  sprite_aparicion_sheet: "aparicion",
  sprite_retirada_sheet: "regreso",
  sprite_conversacion: "conversacion",
  sprite_notificacion: "notificacion",
});

function motionUrlForSpriteId(spriteId) {
  const state = SPRITE_ID_TO_STATE[spriteId] ?? "reposo";
  const sheet = MOTIONS[motionState(state)]?.file ?? "reposo";
  return motionAssetUrl(sheet);
}

/** Rutas base cuando no hay bundle del proceso principal (p. ej. preview.html). */
export const FALLBACK_SPRITE_PATHS = Object.freeze(
  Object.fromEntries(Object.keys(SPRITE_ID_TO_STATE).map((id) => [id, motionUrlForSpriteId(id)])),
);

let dragging = false;
let lastX = 0;
let lastY = 0;
let pttActive = false;
let pttGeneration = 0;
let mediaStream = null;
let mediaRecorder = null;
let audioChunks = [];
const micSession = createMicSession();
let lastMicActive = false;
let sendInFlight = false;
let currentPendingMissionId = null;
let lastSpriteId = "";
let lastMotionSequence = -1;
let shellBound = false;
let dragDistance = 0;
let attachDocEl = null;
let stopKortEl = null;
let expandSpaceEl = null;
let closePresenceEl = null;
let hiddenFileEl = null;
/** @type {ReturnType<typeof attachKortMotion> | null} */
let kortMotion = null;

export function spritePathFromView(view, spriteId) {
  const state = view?.runtimeMotion?.state?.state ?? view?.state ?? SPRITE_ID_TO_STATE[spriteId] ?? "reposo";
  const sheet = MOTIONS[motionState(state)]?.file ?? "reposo";
  return motionAssetUrl(sheet);
}

function applyKortAvatar(view, spriteUrl) {
  if (!kortAvatarEl) return;
  const canon = view.runtimeMotion?.state?.state ?? normalizeToCanonical(view.state, "windows");
  if (typeof kortAvatarEl.setState === "function") {
    kortAvatarEl.setState(canon);
  } else {
    kortAvatarEl.setAttribute("state", canon);
  }
  kortAvatarEl.setAttribute("surface", "windows");
  kortAvatarEl.setAttribute(
    "visual-identity-status",
    view.visualIdentityStatus ?? view.avatar?.visualIdentityStatus ?? "PENDING_HUMAN_APPROVAL",
  );
  kortAvatarEl.setAttribute("appearance", String(view.appearanceProgress ?? 1));
  const reduced = projectMotion(view, Boolean(window.kortDesktop)).reduced;
  kortAvatarEl.setAttribute("reduced-motion", reduced ? "true" : "false");
  if (spriteUrl) {
    kortAvatarEl.setAttribute("sprite-src", spriteUrl);
  } else {
    kortAvatarEl.removeAttribute("sprite-src");
  }
}

function applyAvatarVisual(view) {
  if (!avatarEl || !avatarSpriteEl || !avatarTagEl || !appEl) return;
  const spriteId = view.avatarSpriteId ?? "sprite_reposo";
  const spriteUrl = spritePathFromView(view, spriteId);
  if (kortMotion) {
    kortMotion.apply(view);
  } else if (spriteUrl && spriteId !== lastSpriteId) {
    avatarSpriteEl.src = spriteUrl;
    lastSpriteId = spriteId;
    avatarSpriteEl.classList.remove("hidden");
    avatarEl.classList.add("original-active");
    avatarTagEl.textContent = "ORIGINAL · REVISIÓN";
  }
  applyKortAvatar(view, spriteUrl);

  const showCasita =
    view.state === "aparicion" ||
    view.state === "regreso" ||
    view.state === "retirada" ||
    view.atHome === true;
  appEl.classList.toggle("at-home", Boolean(view.atHome));
  appEl.classList.toggle("casita-visible", showCasita);

  const casitaPath =
    view.avatar?.casita?.fileUrl ??
    view.avatar?.casita?.rendererPath ??
    "../assets/kort-original/environment/casita.png";
  const casitaImg = casitaEl?.querySelector(".casita-art");
  if (casitaImg && casitaPath && casitaImg.getAttribute("src") !== casitaPath) {
    casitaImg.setAttribute("src", casitaPath);
  }
}

export function applyView(view) {
  if (!view || !appEl) return;
  const seq = view.runtimeMotion?.sequence;
  if (Number.isInteger(seq)) {
    if (seq < lastMotionSequence) return;
    lastMotionSequence = seq;
  }
  const live = Boolean(window.kortDesktop);
  const visual = projectMotion(view, live);
  const lang = (view.config?.language ?? "es").split("-")[0];
  const names = {
    es: ["En casa", "Necesito tu atención", "Aquí estoy", "Te escucho", "Estoy pensando", "Hablemos", "Ya lo tengo", "Estoy trabajando", "Vuelvo a casa", "En silencio", "Conectando…", "Sin conexión"],
    en: ["At home", "Your attention", "Here I am", "Listening", "Thinking", "Let's talk", "Ready", "Working", "Going home", "Silent", "Connecting…", "Offline"],
    fr: ["À la maison", "Votre attention", "Me voici", "Je vous écoute", "Je réfléchis", "Parlons", "C'est prêt", "Je travaille", "Je rentre", "Silence", "Connexion…", "Hors ligne"],
    nl: ["Thuis", "Je aandacht", "Hier ben ik", "Ik luister", "Ik denk na", "Laten we praten", "Klaar", "Ik werk", "Naar huis", "Stil", "Verbinden…", "Offline"],
  };
  const ids = ["reposo", "atencion", "salida_casa", "escucha", "pensamiento", "conversacion", "revelacion", "ejecucion", "regreso", "silencio"];
  const labelsForMotion = names[lang] ?? names.es;
  const previewLabel = view.uiStateLabel && !ids.includes(view.uiStateLabel)
    ? view.uiStateLabel
    : labelsForMotion[ids.indexOf(view.state)] ?? labelsForMotion[10];
  const label = !live ? previewLabel
    : visual.connected ? labelsForMotion[ids.indexOf(visual.state)] ?? labelsForMotion[10]
      : labelsForMotion[view.runtimeMotion?.connection === "disconnected" ? 11 : 10];
  if (stateLabel && stateLabel.textContent !== label) stateLabel.textContent = label;
  const presence = !live ? "compact" : (view.presence === "compact" ? "compact" : "silent");
  appEl.className = `app state-${visual.state ?? "connecting"} presence-${presence}`;
  appEl.dataset.presence = presence;
  appEl.classList.toggle("kort-motion-static", visual.reduced || !visual.connected);
  appEl.classList.toggle("kort-offline", live && !visual.connected);
  appEl.style.setProperty("--appearance", String(view.appearanceProgress ?? 1));
  if (alertChip) alertChip.className = `alert-chip ${view.alertLevel}`;
  const off = view.windowLayout?.layoutOffset ?? { x: 0, y: 0 };
  appEl.style.transform = `translate(${off.x}px, ${off.y}px)`;

  if (silentEl) silentEl.setAttribute("aria-pressed", view.silentMode ? "true" : "false");

  const labels = view.config?.uiLabels;
  if (labels && inputEl && formEl && bubbleExpandEl) {
    if (labels.placeholder) inputEl.placeholder = labels.placeholder;
    const submitBtn = formEl.querySelector("button[type='submit']");
    if (submitBtn && labels.send) submitBtn.setAttribute("aria-label", labels.send);
    if (labels.more) {
      bubbleExpandEl.textContent = labels.more;
      bubbleExpandEl.setAttribute("aria-label", labels.more);
    }
    if (view.config.language) document.documentElement.lang = view.config.language;
  }

  const missionInProgress = Boolean(view.mission?.inProgress && !view.mission?.awaitingApproval);
  if (bubbleEl) bubbleEl.classList.toggle("mission-running", missionInProgress);
  if (missionProgressEl) {
    missionProgressEl.setAttribute("aria-hidden", missionInProgress ? "false" : "true");
    missionProgressEl.textContent = missionInProgress ? "Misión en curso" : "";
  }

  const activeText = view.bubble?.text;
  if (activeText && bubbleEl && bubbleTextEl && bubbleExpandEl) {
    const compact = view.bubbleCompact;
    const expanded = view.bubbleDetailExpanded;
    const showFull = expanded || !compact?.truncated;
    bubbleTextEl.textContent = showFull ? activeText : compact.preview;
    bubbleEl.hidden = false;
    bubbleEl.classList.remove("hidden");
    bubbleEl.classList.toggle("detail-expanded", expanded);
    bubbleExpandEl.classList.toggle("hidden", !compact?.truncated || expanded);
    const awaiting = Boolean(view.mission?.awaitingApproval && view.mission?.missionId);
    currentPendingMissionId = awaiting ? view.mission.missionId : null;
    if (missionActionsEl) {
      missionActionsEl.hidden = !awaiting;
      missionActionsEl.classList.toggle("hidden", !awaiting);
    }
  } else if (bubbleEl && bubbleExpandEl) {
    bubbleEl.hidden = true;
    bubbleEl.classList.add("hidden");
    bubbleExpandEl.classList.add("hidden");
    bubbleEl.classList.remove("mission-running", "detail-expanded");
    currentPendingMissionId = null;
    if (missionActionsEl) {
      missionActionsEl.hidden = true;
      missionActionsEl.classList.add("hidden");
    }
  }

  applyAvatarVisual(view);
}

/** Coordenadas en espacio de la ventana (clientX/Y), no relativas al elemento. */
function trackPointerForPassthrough(event) {
  if (!window.kortDesktop?.pointerAt) return;
  window.kortDesktop.pointerAt(event.clientX, event.clientY);
}

function markInteractiveSurface(event) {
  trackPointerForPassthrough(event);
  window.kortDesktop?.markInteractive?.();
}

function emitMicState(micActive, reason) {
  lastMicActive = micActive === true;
  window.kortDesktop?.reportMicState?.({
    micActive: lastMicActive,
    reason,
  });
}

function stopMicTracksAlways(reason) {
  pttGeneration += 1;
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    try {
      mediaRecorder.stop();
    } catch {
      /* el cierre de tracks sigue siendo obligatorio */
    }
  }
  mediaRecorder = null;
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
  }
  const released = micSession.release(reason);
  mediaStream = null;
  pttEl?.classList.remove("recording");
  avatarEl?.classList.remove("ptt-live");
  emitMicState(false, reason);
  return released;
}

async function startPtt() {
  if (!window.kortDesktop?.voicePushStart) return;
  if (pttActive) return;
  stopMicTracksAlways("pre_ptt");
  const gen = ++pttGeneration;
  pttActive = true;
  pttEl?.classList.add("recording");
  avatarEl?.classList.add("ptt-live");
  const started = await window.kortDesktop.voicePushStart();
  if (!started?.ok || !pttActive || gen !== pttGeneration) {
    pttActive = false;
    stopMicTracksAlways("ptt_start_failed");
    return;
  }
  try {
    await micSession.acquire();
    mediaStream = micSession.getStream();
    if (!pttActive || gen !== pttGeneration) {
      stopMicTracksAlways("ptt_aborted_during_acquire");
      await window.kortDesktop?.voicePushCancel?.();
      return;
    }
    emitMicState(micSession.isActive(), "ptt_start");
    audioChunks = [];
    mediaRecorder = new MediaRecorder(mediaStream);
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };
    mediaRecorder.start();
  } catch {
    pttActive = false;
    stopMicTracksAlways("error");
    await window.kortDesktop?.voicePushCancel?.();
  }
}

async function endPtt() {
  if (!pttActive) {
    stopMicTracksAlways("ptt_end_idle");
    return;
  }
  pttActive = false;
  pttEl?.classList.remove("recording");
  avatarEl?.classList.remove("ptt-live");
  const stopRecorder = new Promise((resolve) => {
    if (!mediaRecorder || mediaRecorder.state === "inactive") return resolve();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const guardTimer = setTimeout(done, 1500);
    mediaRecorder.onstop = () => {
      clearTimeout(guardTimer);
      done();
    };
    try {
      mediaRecorder.stop();
    } catch {
      clearTimeout(guardTimer);
      done();
    }
  });
  await stopRecorder;
  let bytes = new Uint8Array(0);
  if (audioChunks.length > 0) {
    const blob = new Blob(audioChunks, { type: "audio/webm" });
    const buf = await blob.arrayBuffer();
    bytes = new Uint8Array(buf);
  }
  stopMicTracksAlways("ptt_end");
  try {
    await window.kortDesktop?.voicePushEnd(bytes);
  } catch {
    stopMicTracksAlways("error");
  }
}

async function cancelPtt() {
  pttActive = false;
  stopMicTracksAlways("ptt_cancel");
  await window.kortDesktop?.voicePushCancel?.();
}

export function bindDesktopShell() {
  if (shellBound) return true;
  bubbleEl = document.getElementById("bubble");
  bubbleTextEl = document.getElementById("bubble-text");
  bubbleExpandEl = document.getElementById("bubble-expand");
  missionActionsEl = document.getElementById("mission-actions");
  missionApproveEl = document.getElementById("mission-approve");
  missionCancelEl = document.getElementById("mission-cancel");
  missionProgressEl = bubbleEl?.querySelector(".mission-progress") ?? null;
  formEl = document.getElementById("quick-form");
  inputEl = document.getElementById("quick-input");
  stateLabel = document.getElementById("state-label");
  alertChip = document.getElementById("alert-chip");
  avatarEl = document.getElementById("avatar");
  avatarSpriteEl = document.getElementById("avatar-sprite");
  kortAvatarEl = document.getElementById("kort-avatar");
  avatarTagEl = document.getElementById("avatar-tag");
  casitaEl = document.getElementById("casita");
  appEl = document.getElementById("app");
  pttEl = document.getElementById("ptt");
  silentEl = document.getElementById("silent-toggle");
  attachDocEl = document.getElementById("attach-doc");
  stopKortEl = document.getElementById("stop-kort");
  expandSpaceEl = document.getElementById("expand-space");
  closePresenceEl = document.getElementById("close-presence");
  hiddenFileEl = document.getElementById("attach-file");
  if (!appEl) return false;
  shellBound = true;

  if (avatarSpriteEl && avatarEl && avatarTagEl) {
    kortMotion = attachKortMotion({
      app: appEl,
      avatar: avatarEl,
      img: avatarSpriteEl,
      tag: avatarTagEl,
    });
  }

  if (window.kortDesktop) {
    window.kortDesktop.onViewUpdate(applyView);
    window.kortDesktop.getState().then(applyView);
    window.kortDesktop.onMicRelease?.((payload) => {
      const reason = payload?.reason ?? "main_release";
      if (reason === "barge_in") {
        stopMicTracksAlways("barge_in");
        return;
      }
      stopMicTracksAlways(reason);
    });
    window.kortDesktop.onGuideStop?.(() => {
      stopMicTracksAlways("guide_stop");
    });
  }

  avatarEl.addEventListener("pointerdown", (e) => {
    dragging = true;
    dragDistance = 0;
    avatarEl.classList.add("is-dragging");
    lastX = e.screenX;
    lastY = e.screenY;
    avatarEl.setPointerCapture(e.pointerId);
    window.kortDesktop?.dragStart();
  });

  avatarEl.addEventListener("pointermove", (e) => {
    markInteractiveSurface(e);
    if (!dragging) return;
    const dx = e.screenX - lastX;
    const dy = e.screenY - lastY;
    dragDistance += Math.hypot(dx, dy);
    lastX = e.screenX;
    lastY = e.screenY;
    window.kortDesktop?.dragDelta(dx, dy);
  });

  avatarEl.addEventListener("pointerup", (e) => {
    dragging = false;
    avatarEl.classList.remove("is-dragging");
    avatarEl.releasePointerCapture(e.pointerId);
    window.kortDesktop?.dragEnd();
    if (dragDistance < 5) window.kortDesktop?.activatePresence?.();
  });

  avatarEl.addEventListener("dblclick", () => {
    window.kortDesktop?.returnHome();
  });

  for (const el of [formEl, inputEl, bubbleEl, bubbleExpandEl, missionApproveEl, missionCancelEl, alertChip, pttEl, silentEl, avatarEl, attachDocEl, stopKortEl, expandSpaceEl, closePresenceEl].filter(Boolean)) {
    el.addEventListener("pointerenter", markInteractiveSurface);
    el.addEventListener("pointerdown", markInteractiveSurface);
    el.addEventListener("pointermove", markInteractiveSurface);
  }

  inputEl?.addEventListener("focus", () => {
    const rect = inputEl.getBoundingClientRect();
    window.kortDesktop?.pointerAt(rect.left + 8, rect.top + 8);
    window.kortDesktop?.markInteractive?.();
  });

  formEl?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sendInFlight) return;
    const text = inputEl.value;
    if (!String(text ?? "").trim()) return;
    sendInFlight = true;
    inputEl.value = "";
    inputEl.disabled = true;
    formEl.querySelector("button[type='submit']")?.setAttribute("disabled", "true");
    try {
      await window.kortDesktop?.sendMessage(text);
    } finally {
      sendInFlight = false;
      inputEl.disabled = false;
      formEl.querySelector("button[type='submit']")?.removeAttribute("disabled");
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      window.kortDesktop?.noteEscape?.();
      window.kortDesktop?.dismiss();
    }
  });

  window.addEventListener("beforeunload", () => {
    stopMicTracksAlways("window_close");
  });
  window.addEventListener("pagehide", () => {
    stopMicTracksAlways("window_close");
  });
  window.addEventListener("error", () => {
    stopMicTracksAlways("error");
  });

  appEl.addEventListener("pointermove", (e) => {
    if (e.target === appEl) trackPointerForPassthrough(e);
  });
  document.addEventListener("pointermove", (e) => {
    if (e.target === document.body || e.target === document.documentElement) {
      trackPointerForPassthrough(e);
    }
  });

  bubbleExpandEl?.addEventListener("click", () => {
    window.kortDesktop?.toggleBubbleDetail();
  });

  missionApproveEl?.addEventListener("click", async () => {
    if (!currentPendingMissionId) return;
    missionApproveEl.disabled = true;
    try {
      await window.kortDesktop?.approveMission(currentPendingMissionId);
    } finally {
      missionApproveEl.disabled = false;
    }
  });

  missionCancelEl?.addEventListener("click", async () => {
    if (!currentPendingMissionId) return;
    missionCancelEl.disabled = true;
    try {
      await window.kortDesktop?.cancelMission(currentPendingMissionId);
    } finally {
      missionCancelEl.disabled = false;
    }
  });

  silentEl?.addEventListener("click", async () => {
    const pressed = silentEl.getAttribute("aria-pressed") === "true";
    await window.kortDesktop?.setSilentMode(!pressed);
  });

  closePresenceEl?.addEventListener("click", () => {
    window.kortDesktop?.deactivatePresence?.();
  });

  expandSpaceEl?.addEventListener("click", () => {
    window.kortDesktop?.openExpandedSpace?.();
  });

  stopKortEl?.addEventListener("click", () => {
    window.kortDesktop?.guideStop?.();
  });

  attachDocEl?.addEventListener("click", () => {
    hiddenFileEl?.click();
  });

  hiddenFileEl?.addEventListener("change", async () => {
    const file = hiddenFileEl.files?.[0];
    if (!file) return;
    await window.kortDesktop?.receiveDocument({
      name: file.name,
      path: typeof file.path === "string" && file.path ? file.path : null,
      sizeBytes: file.size,
      mime: file.type || "application/octet-stream",
    });
    hiddenFileEl.value = "";
  });

  pttEl?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    startPtt();
  });

  pttEl?.addEventListener("pointerup", () => endPtt());
  pttEl?.addEventListener("pointercancel", () => cancelPtt());
  pttEl?.addEventListener("pointerleave", () => {
    if (pttActive) endPtt();
  });

  window.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  window.addEventListener("drop", async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    await window.kortDesktop?.receiveDocument({
      name: file.name,
      path: typeof file.path === "string" && file.path ? file.path : null,
      sizeBytes: file.size,
      mime: file.type || "application/octet-stream",
    });
  });

  window.addEventListener("beforeunload", () => stopMicTracksAlways("window_close"));
  window.addEventListener("pagehide", () => stopMicTracksAlways("window_close"));

  return true;
}

bindDesktopShell();