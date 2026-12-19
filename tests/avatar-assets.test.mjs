import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveAvatarAssetBundle,
  spriteIdForCompanionState,
  ORIGINAL_ASSETS_DIR,
} from "../apps/desktop-windows/lib/avatar-assets.mjs";

test("adaptador avatar: PNG originales vía kort-asset con fallback trazable", async () => {
  const bundle = await resolveAvatarAssetBundle();
  assert.equal(bundle.visualIdentityStatus, "PENDING_HUMAN_APPROVAL");
  assert.equal(bundle.tier, "original_complete");
  assert.ok(bundle.avatarAssetTrace.length >= 1);
  assert.ok(bundle.sprites.sprite_reposo?.fileUrl?.startsWith("kort-asset://"));
  assert.equal(spriteIdForCompanionState("regreso"), "sprite_retirada_sheet");
});

test("MANIFEST original documentado en repo", async () => {
  const { access } = await import("node:fs/promises");
  const path = await import("node:path");
  const manifest = path.join(ORIGINAL_ASSETS_DIR, "MANIFEST.json");
  await access(manifest);
});