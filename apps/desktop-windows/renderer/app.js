const bubbleEl = document.getElementById("bubble");
const formEl = document.getElementById("quick-form");
const inputEl = document.getElementById("quick-input");
const stateLabel = document.getElementById("state-label");
const alertChip = document.getElementById("alert-chip");
const avatarEl = document.getElementById("avatar");
const appEl = document.getElementById("app");

let dragging = false;
let lastX = 0;
let lastY = 0;

function applyView(view) {
  if (!view) return;
  stateLabel.textContent = view.state;
  appEl.className = `app state-${view.state}`;
  alertChip.className = `alert-chip ${view.alertLevel}`;
  const off = view.windowLayout?.layoutOffset ?? { x: 0, y: 0 };
  appEl.style.transform = `translate(${off.x}px, ${off.y}px)`;
  if (view.bubble?.text) {
    bubbleEl.textContent = view.bubble.text;
    bubbleEl.hidden = false;
    bubbleEl.classList.remove("hidden");
  } else {
    bubbleEl.hidden = true;
    bubbleEl.classList.add("hidden");
  }
}

function trackPointerForPassthrough(event) {
  if (!window.kortDesktop) return;
  const target = event.currentTarget;
  const rect = target.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  if (typeof window.kortDesktop.pointerAt === "function") {
    window.kortDesktop.pointerAt(x, y);
  }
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
  trackPointerForPassthrough(e);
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

formEl.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = inputEl.value;
  inputEl.value = "";
  await window.kortDesktop?.sendMessage(text);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.kortDesktop?.dismiss();
});

appEl.addEventListener("pointermove", (e) => {
  if (e.target === appEl) trackPointerForPassthrough(e);
});