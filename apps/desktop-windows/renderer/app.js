import { registerKortAvatarElement } from "./kort-identity/kort-avatar-element.mjs";
import { normalizeToCanonical } from "./kort-identity/states.mjs";
import { attachKortMotion } from "./kort-motion.mjs";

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

/** Rutas base cuando no hay bundle del proceso principal (p. ej. preview.html). */
export const FALLBACK_SPRITE_PATHS = {
  sprite_reposo: "../assets/companion-v1/avatar-reposo.svg",
  sprite_escucha: "../assets/companion-v1/avatar-escucha.svg",
  sprite_pensamiento: "../assets/companion-v1/avatar-pensamiento.svg",
  sprite_ejecucion: "../assets/companion-v1/avatar-pensamiento.svg",
  sprite_respuesta: "../assets/companion-v1/avatar-conversacion.svg",
  sprite_curiosidad: "../assets/companion-v1/avatar-conversacion.svg",
  sprite_documento: "../assets/companion-v1/avatar-conversacion.svg",
  sprite_aparicion_sheet: "../assets/companion-v1/avatar-aparicion.svg",
  sprite_retirada_sheet: "../assets/companion-v1/avatar-regreso.svg",
  sprite_conversacion: "../assets/companion-v1/avatar-conversacion.svg",
  sprite_notificacion: "../assets/companion-v1/avatar-notificacion.svg",
};

let dragging = false;
let lastX = 0;
let lastY = 0;
let pttActive = false;
let mediaStream = null;
let mediaRecorder = null;
let audioChunks = [];
let sendInFlight = false;
let currentPendingMissionId = null;
let lastSpriteId = "";
let shellBound = false;
/** @type {ReturnType<typeof attachKortMotion> | null} */
let kortMotion = null;

export function spritePathFromView(view, spriteId) {
  const fromOriginal = view?.avatar?.sprites?.[spriteId]?.fileUrl;
  if (fromOriginal) return fromOriginal;
  const fromBundle = view?.avatar?.companionV1?.sprites?.[spriteId]?.rendererPath;
  if (fromBundle) return fromBundle;
  return FALLBACK_SPRITE_PATHS[spriteId] ?? FALLBACK_SPRITE_PATHS.sprite_reposo;
}

function applyKortAvatar(view, spriteUrl) {
  if (!kortAvatarEl) return;
  const canon = normalizeToCanonical(view.state, "windows");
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
  const reduced = Boolean(view.config?.reducedMotion);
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
  const useMotionLayer =
    kortMotion &&
    (view.avatar?.tier === "original_complete" || view.avatar?.tier === "original_partial");
  if (useMotionLayer) {
    kortMotion.apply(view);
  } else {
    if (spriteUrl && spriteId !== lastSpriteId) {
      avatarSpriteEl.src = spriteUrl;
      lastSpriteId = spriteId;
    }
    avatarSpriteEl.classList.remove("hidden");
    if (view.avatar?.tier === "original_complete" || view.avatar?.tier === "original_partial") {
      avatarEl.classList.add("original-active");
      avatarTagEl.textContent = view.avatar.tier === "original_complete" ? "ORIGINAL" : "ORIGINAL*";
    } else {
      avatarEl.classList.remove("original-active");
      avatarTagEl.textContent = "COMPANION V1";
    }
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
    view.avatar?.companionV1?.casita?.rendererPath;
  const casitaImg = casitaEl?.querySelector(".casita-art");
  if (casitaImg && casitaPath && casitaImg.getAttribute("src") !== casitaPath) {
    casitaImg.setAttribute("src", casitaPath);
  }
}

export function applyView(view) {
  if (!view || !appEl) return;
  const label = view.uiStateLabel ?? view.state;
  if (stateLabel) stateLabel.textContent = label;
  appEl.className = `app state-${view.state}`;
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

async function ensureMicForPtt() {
  if (mediaStream) return mediaStream;
  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: false,
  });
  return mediaStream;
}

async function startPtt() {
  if (pttActive || !window.kortDesktop?.voicePushStart) return;
  pttActive = true;
  pttEl?.classList.add("recording");
  avatarEl?.classList.add("ptt-live");
  await window.kortDesktop.voicePushStart();
  try {
    const stream = await ensureMicForPtt();
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };
    mediaRecorder.start();
  } catch {
    /* sin permiso de mic: el main usará STT mock vacío */
  }
}

async function endPtt() {
  if (!pttActive) return;
  pttActive = false;
  pttEl?.classList.remove("recording");
  avatarEl?.classList.remove("ptt-live");
  const stopRecorder = new Promise((resolve) => {
    if (!mediaRecorder || mediaRecorder.state === "inactive") return resolve();
    mediaRecorder.onstop = resolve;
    mediaRecorder.stop();
  });
  await stopRecorder;
  let bytes = new Uint8Array(0);
  if (audioChunks.length > 0) {
    const blob = new Blob(audioChunks, { type: "audio/webm" });
    const buf = await blob.arrayBuffer();
    bytes = new Uint8Array(buf);
    const mockPrefix = new TextEncoder().encode("kort-mock:utt-founder-projects");
    if (bytes.length < 32) bytes = mockPrefix;
  } else {
    bytes = new TextEncoder().encode("kort-mock:utt-founder-projects");
  }
  await window.kortDesktop?.voicePushEnd(bytes);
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
  }

  avatarEl.addEventListener("pointerdown", (e) => {
    dragging = true;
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
    lastX = e.screenX;
    lastY = e.screenY;
    window.kortDesktop?.dragDelta(dx, dy);
  });

  avatarEl.addEventListener("pointerup", (e) => {
    dragging = false;
    avatarEl.classList.remove("is-dragging");
    avatarEl.releasePointerCapture(e.pointerId);
    window.kortDesktop?.dragEnd();
  });

  avatarEl.addEventListener("dblclick", () => {
    window.kortDesktop?.returnHome();
  });

  for (const el of [formEl, inputEl, bubbleEl, bubbleExpandEl, missionApproveEl, missionCancelEl, alertChip, pttEl, silentEl, avatarEl].filter(Boolean)) {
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
    if (e.key === "Escape") window.kortDesktop?.dismiss();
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

  pttEl?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    startPtt();
  });

  pttEl?.addEventListener("pointerup", () => endPtt());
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
      sizeBytes: file.size,
      mime: file.type || "application/octet-stream",
    });
  });

  return true;
}

bindDesktopShell();