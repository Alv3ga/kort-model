const bubbleEl = document.getElementById("bubble");
const bubbleTextEl = document.getElementById("bubble-text");
const bubbleExpandEl = document.getElementById("bubble-expand");
const missionActionsEl = document.getElementById("mission-actions");
const missionApproveEl = document.getElementById("mission-approve");
const missionCancelEl = document.getElementById("mission-cancel");
const formEl = document.getElementById("quick-form");
const inputEl = document.getElementById("quick-input");
const stateLabel = document.getElementById("state-label");
const alertChip = document.getElementById("alert-chip");
const avatarEl = document.getElementById("avatar");
const avatarSpriteEl = document.getElementById("avatar-sprite");
const avatarTagEl = document.getElementById("avatar-tag");
const appEl = document.getElementById("app");
const pttEl = document.getElementById("ptt");
const silentEl = document.getElementById("silent-toggle");

let dragging = false;
let lastX = 0;
let lastY = 0;
let pttActive = false;
let mediaStream = null;
let mediaRecorder = null;
let audioChunks = [];
let sendInFlight = false;
let currentPendingMissionId = null;

function applyView(view) {
  if (!view) return;
  const label = view.uiStateLabel ?? view.state;
  stateLabel.textContent = label;
  appEl.className = `app state-${view.state}`;
  appEl.style.setProperty("--appearance", String(view.appearanceProgress ?? 1));
  alertChip.className = `alert-chip ${view.alertLevel}`;
  const off = view.windowLayout?.layoutOffset ?? { x: 0, y: 0 };
  appEl.style.transform = `translate(${off.x}px, ${off.y}px)`;

  silentEl.setAttribute("aria-pressed", view.silentMode ? "true" : "false");

  const labels = view.config?.uiLabels;
  if (labels) {
    if (labels.placeholder) inputEl.placeholder = labels.placeholder;
    const submitBtn = formEl.querySelector("button[type='submit']");
    if (submitBtn && labels.send) submitBtn.setAttribute("aria-label", labels.send);
    if (labels.more) {
      bubbleExpandEl.textContent = labels.more;
      bubbleExpandEl.setAttribute("aria-label", labels.more);
    }
    if (view.config.language) document.documentElement.lang = view.config.language;
  }

  const activeText = view.bubble?.text;
  if (activeText) {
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
  } else {
    bubbleEl.hidden = true;
    bubbleEl.classList.add("hidden");
    bubbleExpandEl.classList.add("hidden");
    currentPendingMissionId = null;
    if (missionActionsEl) {
      missionActionsEl.hidden = true;
      missionActionsEl.classList.add("hidden");
    }
  }

  if (view.avatar?.tier === "original_complete" || view.avatar?.tier === "original_partial") {
    avatarEl.classList.add("original-active");
    avatarTagEl.textContent = view.avatar.tier === "original_complete" ? "ORIGINAL" : "ORIGINAL*";
  } else {
    avatarEl.classList.remove("original-active");
    avatarTagEl.textContent = "PLACEHOLDER";
  }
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
  pttEl.classList.add("recording");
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
  pttEl.classList.remove("recording");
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

if (window.kortDesktop) {
  window.kortDesktop.onViewUpdate(applyView);
  window.kortDesktop.getState().then(applyView);
}

avatarEl.addEventListener("pointerdown", (e) => {
  dragging = true;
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

inputEl.addEventListener("focus", () => {
  const rect = inputEl.getBoundingClientRect();
  window.kortDesktop?.pointerAt(rect.left + 8, rect.top + 8);
  window.kortDesktop?.markInteractive?.();
});

formEl.addEventListener("submit", async (e) => {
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

bubbleExpandEl.addEventListener("click", () => {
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

silentEl.addEventListener("click", async () => {
  const pressed = silentEl.getAttribute("aria-pressed") === "true";
  await window.kortDesktop?.setSilentMode(!pressed);
});

pttEl.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  startPtt();
});

pttEl.addEventListener("pointerup", () => endPtt());
pttEl.addEventListener("pointerleave", () => {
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