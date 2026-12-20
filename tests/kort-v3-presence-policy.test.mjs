import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  resolvePresencePlacement,
  recoverOffscreenPosition,
  workAreaForDpi,
  PRESENCE_MODES,
} from "../apps/desktop-windows/lib/presence-policy.mjs";
import { createPresenceStore } from "../apps/desktop-windows/lib/presence-store.mjs";
import { resolveKortHome } from "../apps/desktop-windows/lib/kort-home.mjs";

const SIZE = { width: 96, height: 120 };

function display({ id, primary = false, x = 0, y = 0, percent = 100 }) {
  const work = workAreaForDpi(percent, { x, y });
  return {
    id,
    primary,
    scaleFactor: work.scaleFactor,
    bounds: { x, y, width: work.width, height: work.height + Math.round(40 / work.scaleFactor) },
    workArea: { x: work.x, y: work.y, width: work.width, height: work.height },
  };
}

test("modos de presencia primary, fixed, active y contextual", () => {
  assert.deepEqual([...PRESENCE_MODES], ["primary", "fixed", "active", "contextual"]);
  const displays = [
    display({ id: 1, primary: true, x: 0 }),
    display({ id: 2, primary: false, x: 1920 }),
  ];

  const primary = resolvePresencePlacement({ mode: "primary", displays, size: SIZE });
  assert.equal(primary.display.id, "1");
  assert.equal(primary.stealFocus, false);
  assert.ok(primary.position.x >= 0);

  const fixed = resolvePresencePlacement({
    mode: "fixed",
    displays,
    saved: { displayId: "2", position: { x: 2000, y: 800 } },
    size: SIZE,
  });
  assert.equal(fixed.display.id, "2");
  assert.equal(fixed.position.x, 2000);

  const activeOff = resolvePresencePlacement({
    mode: "active",
    displays,
    cursorPoint: { x: 2000, y: 100 },
    allowActiveMonitor: false,
    size: SIZE,
  });
  assert.equal(activeOff.display.id, "1");

  const activeOn = resolvePresencePlacement({
    mode: "active",
    displays,
    cursorPoint: { x: 2000, y: 100 },
    allowActiveMonitor: true,
    size: SIZE,
  });
  assert.equal(activeOn.display.id, "2");

  const contextual = resolvePresencePlacement({
    mode: "contextual",
    displays,
    activeWindowBounds: { x: 2100, y: 80, width: 400, height: 300 },
    size: SIZE,
  });
  assert.equal(contextual.display.id, "2");
  assert.ok(contextual.position.x >= 1920);
});

test("DPI 100/125/150/200 mantiene la posición dentro del workArea", () => {
  for (const percent of [100, 125, 150, 200]) {
    const displays = [display({ id: "p", primary: true, percent })];
    const placement = resolvePresencePlacement({ mode: "primary", displays, size: SIZE });
    const area = displays[0].workArea;
    assert.equal(placement.scaleFactor, workAreaForDpi(percent).scaleFactor);
    assert.ok(placement.position.x >= area.x);
    assert.ok(placement.position.y >= area.y);
    assert.ok(placement.position.x + SIZE.width <= area.x + area.width);
    assert.ok(placement.position.y + SIZE.height <= area.y + area.height);
  }
});

test("monitor desconectado y posición fuera de pantalla se recuperan al primario", () => {
  const primary = display({ id: 1, primary: true, x: 0 });
  const secondary = display({ id: 2, primary: false, x: 1920 });
  const saved = { displayId: "2", position: { x: 2500, y: 800 } };
  const afterDisconnect = resolvePresencePlacement({
    mode: "fixed",
    displays: [primary],
    saved,
    size: SIZE,
  });
  assert.equal(afterDisconnect.display.id, "1");
  assert.equal(afterDisconnect.recovered, true);
  assert.ok(afterDisconnect.position.x + SIZE.width <= primary.workArea.width);

  const recovered = recoverOffscreenPosition({ x: 9000, y: 9000 }, [primary, secondary], SIZE, primary);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.display.id, "1");
});

test("persistencia de presencia respeta KORT_HOME sintético", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "kort-presence-"));
  const env = { KORT_HOME: home, KORT_DATA_MODE: "synthetic" };
  assert.equal(resolveKortHome(env), path.resolve(home));
  const store = createPresenceStore({ env });
  const saved = await store.save({
    mode: "fixed",
    displayId: "42",
    position: { x: 120, y: 340 },
  });
  assert.equal(saved.mode, "fixed");
  const loaded = await store.load();
  assert.equal(loaded.displayId, "42");
  assert.deepEqual(loaded.position, { x: 120, y: 340 });
  const raw = JSON.parse(await readFile(store.filePath, "utf8"));
  assert.equal(raw.mode, "fixed");
  assert.equal(store.filePath.startsWith(path.resolve(home)), true);
});
