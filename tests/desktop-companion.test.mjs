import test from "node:test";
import assert from "node:assert/strict";
import {
  COMPANION_STATES,
  VISUAL_IDENTITY_PENDING,
  VALID_TRANSITIONS,
  INVALID_TRANSITION_EXAMPLES,
  isValidTransition,
  listValidTargets,
  createDesktopCompanion,
  createPositionManager,
  homePositionForAnchor,
  createBubblePolicy,
  createProactiveNotificationQueue,
  mapHarnessEventToNotification,
} from "../src/desktop-companion/index.mjs";

function companion(overrides = {}) {
  return createDesktopCompanion({
    monitors: [
      {
        index: 0,
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        workArea: { x: 0, y: 0, width: 1920, height: 1000 },
      },
    ],
    homeAnchor: { monitorIndex: 0, corner: "bottom-right", marginPx: 20 },
    notifications: { minIntervalMs: 1000 },
    ...overrides,
  });
}

function walkStates(c, sequence, eventPrefix = "test") {
  const results = [];
  for (let i = 1; i < sequence.length; i++) {
    const r = c.transition(sequence[i], { event: `${eventPrefix}:${i}` });
    results.push(r);
    assert.equal(r.ok, true, `transición ${sequence[i - 1]} -> ${sequence[i]}: ${JSON.stringify(r)}`);
  }
  return results;
}

test("visualIdentityStatus permanece PENDING_HUMAN_APPROVAL y bloquea assets", () => {
  const c = companion();
  assert.equal(c.visualIdentityStatus, VISUAL_IDENTITY_PENDING);
  assert.throws(() => c.assertVisualAssetAllowed("sprite-final"), /PENDING_HUMAN_APPROVAL/);
  assert.throws(
    () => createDesktopCompanion({ visualIdentityStatus: "APPROVED" }),
    /PENDING_HUMAN_APPROVAL/,
  );
});

test("tabla VALID_TRANSITIONS: todos los destinos listados son aceptados", () => {
  for (const from of COMPANION_STATES) {
    for (const to of VALID_TRANSITIONS[from] ?? []) {
      assert.equal(isValidTransition(from, to), true, `${from} -> ${to}`);
    }
  }
});

test("transiciones inválidas documentadas son rechazadas por el companion", () => {
  for (const entry of INVALID_TRANSITION_EXAMPLES) {
    if (entry.length !== 2) continue;
    const [from, to] = entry;
    assert.equal(isValidTransition(from, to), false, `${from} -> ${to}`);
    const c = companion();
    c.transition(from, { force: true, event: "setup" });
    const r = c.transition(to);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "invalid_transition");
  }
});

test("matriz exhaustiva: solo pares en VALID_TRANSITIONS o mismo estado", () => {
  for (const from of COMPANION_STATES) {
    const allowed = new Set([from, ...listValidTargets(from)]);
    for (const to of COMPANION_STATES) {
      const expected = allowed.has(to);
      assert.equal(isValidTransition(from, to), expected, `${from} -> ${to}`);
    }
  }
});

test("flujo conversación: reposo → escucha → pensamiento → conversacion → regreso → reposo", () => {
  const c = companion();
  assert.equal(c.getState(), "reposo");
  walkStates(c, ["reposo", "escucha", "pensamiento"]);
  c.presentReply("respuesta corta");
  assert.equal(c.getState(), "conversacion");
  walkStates(c, ["conversacion", "regreso", "reposo"]);
});

test("aparición progresiva desde casita llega a reposo", () => {
  const c = companion({ initialState: "aparicion" });
  assert.equal(c.getAppearanceProgress(), 0);
  let done = false;
  for (let i = 0; i < 20 && !done; i += 1) {
    const step = c.tickAppearance(0.2);
    done = step.done === true;
  }
  assert.equal(c.getState(), "reposo");
  assert.equal(c.getAppearanceProgress(), 1);
});

test("avisos desde reposo: notificacion y vuelta a reposo", () => {
  const c = companion();
  walkStates(c, ["reposo", "notificacion", "reposo"]);
});

test("pensamiento no acepta transición directa a notificacion", () => {
  const c = companion();
  walkStates(c, ["reposo", "escucha", "pensamiento"]);
  const r = c.transition("notificacion");
  assert.equal(r.ok, false);
});

test("ingestHarnessEvent muestra aviso desde reposo", () => {
  const c = companion();
  const now = 1_000_000;
  const result = c.ingestHarnessEvent(
    { type: "receipt_fallida", payload: { accion: "aviso" } },
    now,
  );
  assert.equal(result.displayed, true);
  assert.equal(c.getState(), "notificacion");
  assert.ok(c.bubbles.active());
});

test("ingestHarnessEvent en pensamiento encola pero no interrumpe", () => {
  const c = companion();
  walkStates(c, ["reposo", "escucha", "pensamiento"]);
  const result = c.ingestHarnessEvent({ type: "receipt_fallida", payload: { accion: "aviso" } }, 2_000_000);
  assert.equal(result.displayed, false);
  assert.equal(result.reason, "thinking_interrupt_blocked");
  assert.equal(c.getState(), "pensamiento");
  assert.equal(c.notifications.size(), 1);
});

test("cola de avisos respeta rate limit y prioridad", () => {
  const q = createProactiveNotificationQueue({ minIntervalMs: 10_000 });
  const t0 = 0;
  q.enqueue({ id: "a", priority: "baja", title: "A", body: "" });
  q.enqueue({ id: "b", priority: "alta", title: "B", body: "" });
  const first = q.popForDisplay(t0);
  assert.equal(first.suppressed, false);
  assert.equal(first.item.id, "b");
  const second = q.popForDisplay(t0 + 100);
  assert.equal(second.suppressed, true);
  assert.equal(second.reason, "rate_limited");
  const third = q.popForDisplay(t0 + 20_000);
  assert.equal(third.suppressed, false);
  assert.equal(third.item.id, "a");
});

test("silence y snooze suprimen display", () => {
  const q = createProactiveNotificationQueue({ minIntervalMs: 0 });
  q.enqueue({ id: "x", priority: "critica", title: "X", body: "" });
  q.silence(5000);
  const r = q.popForDisplay(1000);
  assert.equal(r.suppressed, true);
  assert.equal(r.reason, "silenced_or_snoozed");
  q.clear();
  q.enqueue({ id: "y", priority: "alta", title: "Y", body: "" });
  q.snooze(9000);
  const r2 = q.popForDisplay(2000);
  assert.equal(r2.suppressed, true);
});

test("silence desde notificacion vuelve a reposo", () => {
  const c = companion();
  walkStates(c, ["reposo", "notificacion"]);
  c.silenceNotifications(9_999_999);
  assert.equal(c.getState(), "reposo");
});

test("snooze desde notificacion inicia regreso", () => {
  const c = companion();
  walkStates(c, ["reposo", "notificacion"]);
  c.snoozeNotifications(9_999_999);
  assert.equal(c.getState(), "regreso");
});

test("movimiento independiente y regreso suave a casita", () => {
  const pm = createPositionManager({
    homeAnchor: { corner: "bottom-right", marginPx: 10, monitorIndex: 0 },
    monitors: [{ x: 0, y: 0, width: 800, height: 600, workArea: { x: 0, y: 0, width: 800, height: 560 } }],
    size: { width: 40, height: 40 },
  });
  const home = pm.snapToHome();
  pm.moveTo(100, 100);
  assert.equal(pm.isAtHome(), false);
  let done = false;
  for (let i = 0; i < 50 && !done; i++) {
    const step = pm.stepReturnHome({ stepPx: 30 });
    done = step.done;
  }
  assert.equal(pm.isAtHome(), true);
  assert.deepEqual(pm.getPosition(), home);
});

test("prefers-reduced-motion acorta regreso a un paso", () => {
  const pm = createPositionManager();
  pm.moveTo(400, 300);
  const step = pm.stepReturnHome({ stepPx: 5, reducedMotion: true });
  assert.equal(step.done, true);
  assert.equal(pm.isAtHome(), true);
});

test("homePositionForAnchor respeta márgenes y esquina", () => {
  const work = { x: 100, y: 50, width: 800, height: 500 };
  const pos = homePositionForAnchor(work, { corner: "top-left", marginPx: 8 }, { width: 32, height: 32 });
  assert.equal(pos.x, 108);
  assert.equal(pos.y, 58);
});

test("presentReply crea bocadillo y mapHarnessEvent no incluye rutas", () => {
  const c = companion();
  walkStates(c, ["reposo", "escucha", "pensamiento"]);
  const r = c.presentReply("Hola desde el harness");
  assert.equal(r.ok, true);
  assert.equal(c.getState(), "conversacion");
  const mapped = mapHarnessEventToNotification({ type: "founder_stale" });
  assert.equal(mapped.source, "harness");
  assert.doesNotMatch(JSON.stringify(mapped), /\\\\|C:\\\\|\/home\//);
});

test("política de bocadillos con prefers-reduced-motion", () => {
  const b = createBubblePolicy({ prefersReducedMotion: true, defaultDurationMs: 20_000 });
  const hint = b.animationHint();
  assert.equal(hint.enter, "instant");
  b.enqueue({ id: "1", kind: "dialogo", text: "t" });
  const active = b.active();
  assert.ok(active.durationMs <= 6000);
});

test("onUserAttention desde reposo y notificacion", () => {
  const c = companion();
  assert.ok(c.onUserAttention().ok);
  assert.equal(c.getState(), "escucha");
  const c2 = companion();
  walkStates(c2, ["reposo", "notificacion"]);
  assert.ok(c2.onUserAttention().ok);
  assert.equal(c2.getState(), "escucha");
});

test("dismissConversation encadena regreso y tickReturnHome llega a reposo", () => {
  const c = companion();
  walkStates(c, ["reposo", "escucha", "pensamiento", "conversacion"]);
  c.dismissConversation();
  assert.equal(c.getState(), "regreso");
  let ticks = 0;
  while (c.getState() === "regreso" && ticks < 100) {
    c.tickReturnHome({ stepPx: 80 });
    ticks++;
  }
  assert.equal(c.getState(), "reposo");
  assert.equal(c.position.isAtHome(), true);
});

test("todos los estados son alcanzables con secuencia válida", () => {
  const sequences = {
    aparicion: ["aparicion"],
    reposo: ["reposo"],
    escucha: ["reposo", "escucha"],
    pensamiento: ["reposo", "escucha", "pensamiento"],
    ejecucion: ["reposo", "escucha", "pensamiento", "ejecucion"],
    respuesta: ["reposo", "escucha", "pensamiento", "respuesta"],
    curiosidad: ["reposo", "curiosidad"],
    recepcion_documento: ["reposo", "escucha", "recepcion_documento"],
    conversacion: ["reposo", "escucha", "pensamiento", "conversacion"],
    notificacion: ["reposo", "notificacion"],
    regreso: ["reposo", "escucha", "regreso"],
  };
  for (const state of COMPANION_STATES) {
    const c = state === "aparicion" ? companion({ initialState: "aparicion" }) : companion();
    walkStates(c, sequences[state], state);
    assert.equal(c.getState(), state);
  }
});