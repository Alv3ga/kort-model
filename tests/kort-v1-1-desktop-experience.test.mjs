import test from "node:test";
import assert from "node:assert/strict";
import { createDesktopCompanion } from "../src/desktop-companion/index.mjs";
import { COMPANION_STATE_UI_ALIAS } from "../src/desktop-companion/constants.mjs";
import { createVoiceDesktopBridge } from "../apps/desktop-windows/lib/voice-desktop-bridge.mjs";
import { createBubblePolicy } from "../src/desktop-companion/bubbles.mjs";

function companion() {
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
  });
}

test("estados v1.1: curiosidad, documento, respuesta y retirada (alias)", () => {
  const c = companion();
  const cur = c.showCuriosity("¿Quieres ver el informe?");
  assert.equal(cur.ok, true);
  assert.equal(c.getState(), "curiosidad");
  c.transition("reposo", { event: "test_reset", force: true });
  c.transition("escucha", { event: "test" });
  const doc = c.receiveDocument({ name: "factura.pdf" });
  assert.equal(doc.ok, true);
  assert.equal(c.getState(), "recepcion_documento");
  assert.equal(COMPANION_STATE_UI_ALIAS.retirada, "regreso");
});

test("bocadillo compacto y expansión de detalle", () => {
  const b = createBubblePolicy({ compactMaxChars: 20 });
  const long = "Un texto largo que debe recortarse para conversación compacta en el escritorio.";
  const compact = b.compactPreview(long);
  assert.equal(compact.truncated, true);
  assert.ok(compact.preview.endsWith("…"));
  b.toggleDetailExpanded();
  assert.equal(b.isDetailExpanded(), true);
});

test("voz push-to-talk no usa escucha permanente (máquina local mock)", async () => {
  const bridge = createVoiceDesktopBridge({ useMocks: true });
  assert.ok(bridge.pushToTalkStart());
  const audio = new TextEncoder().encode("kort-mock:utt-mode-focus");
  const utter = await bridge.completeUtterance(audio, { alreadyListening: true });
  assert.equal(utter.ok, true);
  assert.match(utter.text, /concentración/i);
});