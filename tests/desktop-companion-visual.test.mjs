import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveAvatarAssetBundle,
  resolveCompanionV1Bundle,
  spriteIdForCompanionState,
  COMPANION_V1_RENDERER_PATHS,
} from "../apps/desktop-windows/lib/avatar-assets.mjs";
import { createPlaceholderVisualSpec, bubbleAndQuickFormSeparated } from "../apps/desktop-windows/lib/placeholder-visual.mjs";
import { WINDOW_UI_RECTS } from "../apps/desktop-windows/lib/window-geometry.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const REQUIRED_DOM_IDS = [
  "app",
  "casita",
  "bubble",
  "bubble-text",
  "bubble-expand",
  "mission-actions",
  "mission-approve",
  "mission-cancel",
  "quick-form",
  "quick-input",
  "ptt",
  "silent-toggle",
  "alert-chip",
  "avatar",
  "avatar-sprite",
  "avatar-tag",
  "state-label",
];

test("index.html conserva los 17 id DOM del shell", async () => {
  const html = await readFile(
    path.join(REPO, "apps/desktop-windows/renderer/index.html"),
    "utf8",
  );
  for (const id of REQUIRED_DOM_IDS) {
    assert.match(html, new RegExp(`id="${id}"`), `falta #${id}`);
  }
});

test("preview.html autocontenido referencia catálogo y estilos compartidos", async () => {
  const html = await readFile(
    path.join(REPO, "apps/desktop-windows/renderer/preview.html"),
    "utf8",
  );
  assert.match(html, /catálogo visual companion v1/i);
  assert.match(html, /styles\.css/);
  assert.match(html, /reduce-motion-manual/);
  for (const state of ["aparicion", "reposo", "escucha", "pensamiento", "conversacion", "notificacion", "regreso"]) {
    assert.match(html, new RegExp(state));
  }
});

test("companion v1 SVG enlazado y pendiente de aprobación humana", async () => {
  const bundle = await resolveCompanionV1Bundle();
  assert.equal(bundle.visualIdentityStatus, "PENDING_HUMAN_APPROVAL");
  assert.equal(bundle.complete, true);
  assert.ok(bundle.sprites.sprite_reposo?.rendererPath);
  const avatarBundle = await resolveAvatarAssetBundle();
  assert.equal(avatarBundle.visualIdentityStatus, "PENDING_HUMAN_APPROVAL");
  assert.ok(
    avatarBundle.tier === "original_complete" || avatarBundle.tier === "original_partial",
    `se esperaban PNG originales, obtuvo ${avatarBundle.tier}`
  );
  assert.ok(avatarBundle.companionV1?.complete);
});

test("spriteIdForCompanionState cubre notificacion y conversacion", () => {
  assert.equal(spriteIdForCompanionState("notificacion"), "sprite_notificacion");
  assert.equal(spriteIdForCompanionState("conversacion"), "sprite_conversacion");
  assert.equal(spriteIdForCompanionState("regreso"), "sprite_retirada_sheet");
});

test("placeholder visual v1 referencia rutas companion sin romper geometría", () => {
  const spec = createPlaceholderVisualSpec();
  assert.equal(spec.id, "kort-companion-visual-v1");
  assert.equal(spec.pendingHumanApproval, true);
  assert.equal(spec.defaultSprite, COMPANION_V1_RENDERER_PATHS.sprite_reposo);
  assert.equal(bubbleAndQuickFormSeparated(WINDOW_UI_RECTS), true);
});

test("styles: reduced-motion y burbuja con selección de texto", async () => {
  const css = await readFile(
    path.join(REPO, "apps/desktop-windows/renderer/styles.css"),
    "utf8",
  );
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /reduce-motion-manual/);
  assert.match(css, /\.bubble[\s\S]*user-select:\s*text/);
});