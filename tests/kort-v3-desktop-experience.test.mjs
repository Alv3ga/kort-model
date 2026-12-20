import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeInteractiveRegions, pointInRegions } from "../apps/desktop-windows/lib/placeholder-visual.mjs";
import { KORT_VISUAL_THEME_V3, resolveVisualAsset } from "../apps/desktop-windows/lib/visual-theme.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("presencia silenciosa oculta controles y el click-through queda en el avatar", async () => {
  const html = await readFile(path.join(REPO, "apps/desktop-windows/renderer/index.html"), "utf8");
  const css = await readFile(path.join(REPO, "apps/desktop-windows/renderer/styles.css"), "utf8");
  assert.match(html, /presence-silent/);
  assert.match(html, /id="expand-space"/);
  assert.match(html, /id="attach-doc"/);
  assert.match(html, /id="stop-kort"/);
  assert.match(html, /id="close-presence"/);
  assert.match(css, /\.app\.presence-silent \.conversation-surface \{ display: none; \}/);
  const silent = computeInteractiveRegions({ width: 360, height: 320 }, { presence: "silent" });
  assert.equal(silent.length, 1);
  assert.equal(silent[0].id, "avatar");
  assert.equal(pointInRegions(20, 20, silent), false);
  const compact = computeInteractiveRegions({ width: 360, height: 320 }, null);
  assert.ok(compact.some((r) => r.id === "quick-input"));
  assert.ok(compact.some((r) => r.id === "expand-space"));
});

test("espacio ampliado y preview móvil sintético existen y no exponen loopback público", async () => {
  const expanded = await readFile(path.join(REPO, "apps/desktop-windows/renderer/expanded.html"), "utf8");
  const preview = await readFile(path.join(REPO, "apps/desktop-windows/preview/kort-v3-mobile-preview.html"), "utf8");
  assert.match(expanded, /Historial \/ memoria/);
  assert.match(expanded, /Founder/);
  assert.match(preview, /MODO SIMULADO/);
  assert.doesNotMatch(preview, /credencial\.txt/);
  assert.doesNotMatch(preview, /8794/);
  assert.match(preview, /Kortia/);
});

test("tema visual V3 permanece pendiente de aprobación y desacoplado", () => {
  assert.equal(KORT_VISUAL_THEME_V3.visualIdentityStatus, "PENDING_HUMAN_APPROVAL");
  assert.equal(resolveVisualAsset(KORT_VISUAL_THEME_V3, "motion/reposo.png"), "assets/kort-original/motion/reposo.png");
  assert.throws(() => resolveVisualAsset(KORT_VISUAL_THEME_V3, "../secret.png"));
});
