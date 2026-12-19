import test from "node:test";
import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PRESENCE_CAPABILITY_TO_ENGINE,
  WINDOWS_COMPANION_STATES,
  engineStateFromPresenceCapability,
  normalizeToCanonical
} from "../src/kort-identity/states.mjs";
import { COMPANION_STATES, COMPANION_STATE_UI_ALIAS } from "../src/desktop-companion/constants.mjs";
import { MOTIONS, motionState } from "../apps/desktop-windows/renderer/kort-motion.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MOTION_DIR = path.join(REPO, "apps/desktop-windows/assets/kort-original/motion");

const REAL_CAPABILITIES = Object.freeze([
  "reposo",
  "escucha",
  "pensamiento",
  "conversacion",
  "acompanamiento",
  "ejecucion",
  "aviso",
  "resultados",
  "regreso_casa"
]);

test("Frente I: cada capacidad de presencia mapea a un estado real del motor y a una hoja motion existente", async () => {
  assert.deepEqual(Object.keys(PRESENCE_CAPABILITY_TO_ENGINE), [...REAL_CAPABILITIES]);
  assert.equal(Object.keys(MOTIONS).length, 8);

  for (const capability of REAL_CAPABILITIES) {
    const engine = engineStateFromPresenceCapability(capability);
    assert.ok(engine, `capacidad sin motor: ${capability}`);
    assert.ok(COMPANION_STATES.includes(engine), `${capability} → ${engine} no es estado del motor`);
    assert.ok(WINDOWS_COMPANION_STATES.includes(engine));
    const sheet = motionState(capability);
    assert.ok(MOTIONS[sheet], `${capability} no resuelve a una hoja MOTIONS`);
    await access(path.join(MOTION_DIR, `${MOTIONS[sheet].file}.png`));
    assert.equal(normalizeToCanonical(capability), normalizeToCanonical(engine));
  }

  assert.equal(engineStateFromPresenceCapability("acompanamiento"), "conversacion");
  assert.equal(engineStateFromPresenceCapability("aviso"), "notificacion");
  assert.equal(engineStateFromPresenceCapability("resultados"), "respuesta");
  assert.equal(engineStateFromPresenceCapability("regreso_casa"), "regreso");
  assert.equal(COMPANION_STATE_UI_ALIAS.acompanamiento, "conversacion");
  assert.equal(COMPANION_STATE_UI_ALIAS.aviso, "notificacion");
  assert.equal(COMPANION_STATE_UI_ALIAS.resultados, "respuesta");
  assert.equal(COMPANION_STATE_UI_ALIAS.regreso_casa, "regreso");
  assert.equal(motionState("ejecucion"), "pensamiento");
  assert.equal(motionState("conversacion"), "respuesta");
  assert.equal(motionState("aviso"), "respuesta");
  assert.equal(motionState("regreso_casa"), "regreso");
  assert.equal(engineStateFromPresenceCapability("identidad_alternativa"), null);
});
