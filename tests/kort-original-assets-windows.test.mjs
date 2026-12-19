import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  parseKortAssetUrl,
  resolveKortAssetFile,
  kortAssetRequestToFileUrl
} from "../apps/desktop-windows/lib/kort-asset-protocol.mjs";
import { ORIGINAL_ASSETS_DIR } from "../apps/desktop-windows/lib/avatar-assets.mjs";
import { MOTIONS } from "../apps/desktop-windows/renderer/kort-motion.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = path.join(REPO, "apps/desktop-windows/assets/kort-original");

function pngSize(buf) {
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test("todos los PNG originales y hojas motion resuelven por kort-asset://", async () => {
  const manifest = JSON.parse(await readFile(path.join(ASSETS, "MANIFEST.json"), "utf8"));
  const motion = JSON.parse(await readFile(path.join(ASSETS, "motion/MOTION.json"), "utf8"));
  const relatives = [
    ...manifest.required.map((entry) => entry.path),
    "environment/casita.png",
    "Kort-icon.png",
    ...Object.values(motion.states).map((state) => state.file)
  ];
  const unique = [...new Set(relatives)];
  assert.ok(unique.length >= 18);

  for (const rel of unique) {
    const posixRel = rel.replace(/\\/g, "/");
    const parsed = parseKortAssetUrl(`kort-asset://${posixRel}`);
    assert.equal(parsed, posixRel);
    const abs = await resolveKortAssetFile(posixRel, { assetsRoot: ASSETS });
    await access(abs);
    const fileUrl = await kortAssetRequestToFileUrl(`kort-asset://${posixRel}`);
    assert.equal(fileUrl, pathToFileURL(abs).href);
    assert.equal(fileUrl.includes("\\"), false);
    if (posixRel.endsWith(".png")) {
      const size = pngSize(await readFile(abs));
      if (posixRel.startsWith("motion/")) {
        const state = Object.values(motion.states).find((s) => s.file === posixRel);
        assert.equal(size.height, 110);
        assert.equal(size.width, 96 * state.frames);
      }
    }
  }

  for (const spec of Object.values(MOTIONS)) {
    await resolveKortAssetFile(`motion/${spec.file}.png`, { assetsRoot: ORIGINAL_ASSETS_DIR });
  }
});

test("kort-asset:// acepta separadores Windows y rechaza unidades absolutas", async () => {
  const parsed = parseKortAssetUrl("kort-asset://motion/reposo.png");
  assert.equal(parsed, "motion/reposo.png");
  const abs = await resolveKortAssetFile("motion\\reposo.png", { assetsRoot: ASSETS });
  assert.equal(path.basename(abs), "reposo.png");
  await assert.rejects(() => resolveKortAssetFile("C:/Windows/notepad.exe", { assetsRoot: ASSETS }), /path_traversal/);
  await assert.rejects(() => resolveKortAssetFile("\\\\server\\share\\x.png", { assetsRoot: ASSETS }), /path_traversal/);
});
