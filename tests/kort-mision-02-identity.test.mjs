import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CANONICAL_PRESENCE_STATES,
  normalizeToCanonical,
  canonicalFromWindowsState,
  canonicalFromKortiaState,
  windowsStateFromCanonical,
} from "../src/kort-identity/states.mjs";
import { COMPANION_STATES, isValidTransition } from "../src/desktop-companion/index.mjs";
import { spriteIdForCompanionState } from "../apps/desktop-windows/lib/avatar-assets.mjs";
import {
  parseKortAssetUrl,
  resolveKortAssetFile,
} from "../apps/desktop-windows/lib/kort-asset-protocol.mjs";
import { MOTION_SURFACES, motionClassForState } from "../src/kort-identity/motion-tokens.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RENDERER_APP = path.join(REPO, "apps/desktop-windows/renderer/app.js");
const MOTION_CSS = path.join(REPO, "src/kort-identity/kort-motion.css");
const HARNESS = path.join(REPO, "apps/desktop-windows/visual-harness/kort-identity-harness.html");

test("contrato: seis estados canónicos de presencia", () => {
  assert.deepEqual(CANONICAL_PRESENCE_STATES, [
    "reposo",
    "escucha",
    "pensamiento",
    "ejecucion",
    "recepcion_documento",
    "respuesta",
  ]);
});

test("mapeos Windows/Kortia hacia canónico incluyen ejecucion", () => {
  assert.equal(canonicalFromWindowsState("ejecucion"), "ejecucion");
  assert.equal(canonicalFromKortiaState("processing"), "ejecucion");
  assert.equal(windowsStateFromCanonical("ejecucion"), "ejecucion");
  assert.equal(normalizeToCanonical("conversacion", "windows"), "respuesta");
});

test("motor Windows incluye ejecucion y transiciones válidas", () => {
  assert.ok(COMPANION_STATES.includes("ejecucion"));
  assert.equal(isValidTransition("pensamiento", "ejecucion"), true);
  assert.equal(isValidTransition("ejecucion", "respuesta"), true);
  assert.equal(isValidTransition("reposo", "ejecucion"), false);
});

test("spriteId para ejecucion documentado", () => {
  assert.equal(spriteIdForCompanionState("ejecucion"), "sprite_ejecucion");
});

test("kort-asset:// rechaza path traversal (fail-closed)", async () => {
  const assetsRoot = path.join(REPO, "apps/desktop-windows/assets/kort-original");
  await assert.rejects(() => resolveKortAssetFile("../package.json", { assetsRoot }), /path_traversal/);
  await assert.rejects(() => resolveKortAssetFile("sprites/../../electron/main.mjs", { assetsRoot }), /path_traversal/);
  const rel = parseKortAssetUrl("kort-asset://sprites/reposo.png");
  assert.equal(rel, "sprites/reposo.png");
});

test("renderer app.js cablea avatarSpriteEl y kort-avatar", async () => {
  const source = await readFile(RENDERER_APP, "utf8");
  assert.match(source, /avatarSpriteEl/);
  assert.match(source, /kortAvatarEl|kort-avatar/);
  assert.match(source, /sprite-src|spriteUrl/);
});

test("CSS motion incluye 6 estados y prefers-reduced-motion", async () => {
  const css = await readFile(MOTION_CSS, "utf8");
  for (const state of CANONICAL_PRESENCE_STATES) {
    assert.match(css, new RegExp(`kort-motion--${state.replace("_", "_")}`));
  }
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /data-reduced-motion/);
});

test("tokens de superficie cubren windows, kortia, mobile", () => {
  assert.deepEqual([...MOTION_SURFACES], ["windows", "kortia", "mobile"]);
  for (const state of CANONICAL_PRESENCE_STATES) {
    const cls = motionClassForState(state, "mobile");
    assert.match(cls, /kort-motion--/);
    assert.match(cls, /kort-motion-surface--mobile/);
  }
});

test("harness visual interactivo documentado", async () => {
  const html = await readFile(HARNESS, "utf8");
  assert.match(html, /CANONICAL_PRESENCE_STATES/);
  assert.match(html, /MOTION_SURFACES/);
  assert.match(html, /toggle-reduced/);
});

test("Web Component: registro seguro sin DOM (Node)", async () => {
  const { registerKortAvatarElement, getKortAvatarElementClass } = await import(
    "../src/kort-identity/kort-avatar-element.mjs"
  );
  assert.equal(getKortAvatarElementClass(), null);
  assert.equal(registerKortAvatarElement("kort-avatar"), false);
});

test("protocolo kort-asset registrado en entry Electron", async () => {
  const mainEntry = await readFile(path.join(REPO, "apps/desktop-windows/electron/main.mjs"), "utf8");
  const mainApp = await readFile(path.join(REPO, "apps/desktop-windows/electron/main-app.mjs"), "utf8");
  assert.match(mainEntry, /registerSchemesAsPrivileged/);
  assert.match(mainEntry, /kort-asset/);
  assert.match(mainApp, /protocol\.handle\("kort-asset"/);
});