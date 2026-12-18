import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_COMPANION_SIZE, DEFAULT_HOME_ANCHOR } from "../src/desktop-companion/constants.mjs";
import {
  homePositionForAnchor,
  clampPositionToWorkArea,
  createPositionManager,
} from "../src/desktop-companion/position.mjs";
import {
  computeWindowPlacement,
  idealWindowBounds,
  DESKTOP_WINDOW_SIZE,
  WINDOW_UI_RECTS,
  layoutUiRectsWithOffset,
  rectFullyInside,
  windowBoundsInsideWorkArea,
  clampWindowBoundsToWorkArea,
} from "../apps/desktop-windows/lib/window-geometry.mjs";
import { bubbleAndQuickFormSeparated } from "../apps/desktop-windows/lib/placeholder-visual.mjs";

const WINDOW = DESKTOP_WINDOW_SIZE;
const WINDOW_ORIGIN = { x: 0, y: 0, ...WINDOW };

function assertZeroClip(placement, label) {
  assert.equal(
    windowBoundsInsideWorkArea(placement.bounds, placement._workArea),
    true,
    `${label}: ventana fuera de workArea`,
  );
  const ui = layoutUiRectsWithOffset(placement.layoutOffset);
  for (const [name, rect] of Object.entries(ui)) {
    assert.equal(
      rectFullyInside(rect, WINDOW_ORIGIN),
      true,
      `${label}: ${name} recortado ${JSON.stringify(rect)} offset=${JSON.stringify(placement.layoutOffset)}`,
    );
  }
}

function placementForAnchor(workArea, corner) {
  const home = homePositionForAnchor(
    workArea,
    { corner, marginPx: DEFAULT_HOME_ANCHOR.marginPx },
    DEFAULT_COMPANION_SIZE,
  );
  const placement = computeWindowPlacement(home, workArea);
  return { ...placement, _workArea: workArea, companionPos: home };
}

const WORK_1920_1040 = { x: 0, y: 0, width: 1920, height: 1040 };
const WORK_1707_960 = { x: 0, y: 0, width: 1707, height: 960 };
const WORK_1280_720 = { x: 0, y: 0, width: 1280, height: 720 };
const WORK_SECONDARY = { x: 1920, y: 0, width: 1920, height: 1040 };

test("bubble y quick-form sin solapamiento vertical", () => {
  assert.equal(bubbleAndQuickFormSeparated(WINDOW_UI_RECTS), true);
});

test("bottom-right 1920×1040: ventana sin desborde (+116 px corregido)", () => {
  const p = placementForAnchor(WORK_1920_1040, "bottom-right");
  assert.equal(p.bounds.x + p.bounds.width, 1920);
  assert.ok(p.bounds.y + p.bounds.height <= 1040);
  assert.equal(p.ideal.x, p.companionPos.x - 132);
  assert.equal(p.ideal.x - p.bounds.x, 116, "desborde histórico en el borde derecho");
  assertZeroClip(p, "bottom-right-1920");
});

test("cuatro anclajes en 1920×1040 y 1707×960 (150 % DPI)", () => {
  for (const workArea of [WORK_1920_1040, WORK_1707_960]) {
    for (const corner of ["bottom-right", "bottom-left", "top-right", "top-left"]) {
      assertZeroClip(placementForAnchor(workArea, corner), `${corner}@${workArea.width}`);
    }
  }
});

test("pantalla pequeña 1280×720", () => {
  for (const corner of ["bottom-right", "bottom-left", "top-right", "top-left"]) {
    assertZeroClip(placementForAnchor(WORK_1280_720, corner), `small-${corner}`);
  }
});

test("monitor secundario con workArea.x > 0", () => {
  const mgr = createPositionManager({
    monitors: [
      {
        index: 0,
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        workArea: WORK_1920_1040,
      },
      {
        index: 1,
        x: 1920,
        y: 0,
        width: 1920,
        height: 1080,
        workArea: WORK_SECONDARY,
      },
    ],
    homeAnchor: { monitorIndex: 1, corner: "bottom-right", marginPx: 16 },
  });
  mgr.snapToHome();
  const pos = mgr.getPosition();
  const placement = computeWindowPlacement(pos, WORK_SECONDARY);
  const full = { ...placement, _workArea: WORK_SECONDARY };
  assertZeroClip(full, "multimon-br");
  assert.equal(placement.bounds.x, WORK_SECONDARY.x + WORK_SECONDARY.width - WINDOW.width);
});

test("arrastre pegado a los cuatro bordes y esquinas", () => {
  const workArea = WORK_1920_1040;
  const mgr = createPositionManager({
    monitors: [{ index: 0, x: 0, y: 0, width: 1920, height: 1080, workArea }],
    homeAnchor: { monitorIndex: 0, corner: "bottom-right", marginPx: 16 },
  });
  const size = DEFAULT_COMPANION_SIZE;
  const edgeTargets = [
    { x: workArea.x, y: workArea.y },
    { x: workArea.x + workArea.width - size.width, y: workArea.y },
    { x: workArea.x, y: workArea.y + workArea.height - size.height },
    {
      x: workArea.x + workArea.width - size.width,
      y: workArea.y + workArea.height - size.height,
    },
    { x: workArea.x, y: workArea.y + workArea.height - size.height },
    { x: workArea.x + workArea.width - size.width, y: workArea.y },
  ];
  mgr.setDragging(true);
  for (const target of edgeTargets) {
    mgr.moveTo(target.x, target.y);
    const pos = mgr.getPosition();
    const placement = computeWindowPlacement(pos, workArea);
    assertZeroClip({ ...placement, _workArea: workArea }, `drag-${pos.x},${pos.y}`);
  }
});

test("clampPositionToWorkArea del compañero + ventana: invariante conjunta", () => {
  const workArea = WORK_1707_960;
  let pos = { x: 9999, y: 9999 };
  pos = clampPositionToWorkArea(pos, workArea, DEFAULT_COMPANION_SIZE);
  const placement = computeWindowPlacement(pos, workArea);
  assertZeroClip({ ...placement, _workArea: workArea }, "clamped-companion");
});

test("idealWindowBounds y clampWindowBoundsToWorkArea son reversibles en eje X", () => {
  const companion = { x: 1808, y: 904 };
  const ideal = idealWindowBounds(companion);
  const clamped = clampWindowBoundsToWorkArea(ideal, WORK_1920_1040);
  assert.equal(clamped.x, 1560);
  assert.equal(clamped.x + clamped.width, 1920);
});

test("layoutOffset mantiene UI dentro cuando la compensación ideal excede márgenes", () => {
  const p = placementForAnchor(WORK_1920_1040, "bottom-right");
  assert.ok(p.desiredOffset.x > 0);
  assert.ok(p.layoutOffset.x <= p.desiredOffset.x);
  assert.ok(p.layoutOffset.x >= 0);
  const ui = layoutUiRectsWithOffset(p.layoutOffset);
  assert.ok(ui.bubble.x + ui.bubble.width <= WINDOW.width);
  assert.ok(ui.bubble.x >= 0);
});