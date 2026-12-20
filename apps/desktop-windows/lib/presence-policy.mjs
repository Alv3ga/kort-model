/**
 * Política de presencia multi-monitor. Módulo puro, sin Electron.
 * No roba el foco: solo calcula display, workArea y posición.
 */

export const PRESENCE_MODES = Object.freeze(["primary", "fixed", "active", "contextual"]);

export const DPI_SCALE_BY_PERCENT = Object.freeze({
  100: 1,
  125: 1.25,
  150: 1.5,
  200: 2,
});

export const DEFAULT_PRESENCE = Object.freeze({
  mode: "primary",
  allowActiveMonitor: false,
  displayId: null,
  position: null,
  corner: "bottom-right",
  marginPx: 16,
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function normalizePresenceMode(mode) {
  return PRESENCE_MODES.includes(mode) ? mode : "primary";
}

export function displayIdOf(display, index = 0) {
  if (display?.id != null && display.id !== "") return String(display.id);
  if (display?.displayId != null && display.displayId !== "") return String(display.displayId);
  return `index:${index}`;
}

export function normalizeDisplay(display, index = 0) {
  const bounds = display?.bounds ?? {
    x: display?.x ?? 0,
    y: display?.y ?? 0,
    width: display?.width ?? 1920,
    height: display?.height ?? 1080,
  };
  const workArea = display?.workArea ?? bounds;
  return {
    id: displayIdOf(display, index),
    index,
    primary: display?.primary === true,
    scaleFactor: Number(display?.scaleFactor) > 0 ? Number(display.scaleFactor) : 1,
    bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    workArea: { x: workArea.x, y: workArea.y, width: workArea.width, height: workArea.height },
  };
}

export function normalizeDisplays(displays = []) {
  return displays.map((display, index) => normalizeDisplay(display, index));
}

export function findPrimaryDisplay(displays) {
  const list = normalizeDisplays(displays);
  return list.find((d) => d.primary) ?? list[0] ?? normalizeDisplay({
    id: "fallback",
    primary: true,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  }, 0);
}

export function findDisplayById(displays, displayId) {
  if (displayId == null || displayId === "") return null;
  const list = normalizeDisplays(displays);
  return list.find((d) => d.id === String(displayId)) ?? null;
}

export function pointInRect(point, rect) {
  if (!point || !rect) return false;
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  );
}

export function displayContainingPoint(displays, point) {
  const list = normalizeDisplays(displays);
  return list.find((d) => pointInRect(point, d.bounds) || pointInRect(point, d.workArea)) ?? null;
}

export function displayForWindowBounds(displays, windowBounds) {
  if (!windowBounds) return null;
  const center = {
    x: windowBounds.x + windowBounds.width / 2,
    y: windowBounds.y + windowBounds.height / 2,
  };
  return displayContainingPoint(displays, center);
}

export function scaleFactorForDpiPercent(percent) {
  return DPI_SCALE_BY_PERCENT[percent] ?? 1;
}

/** Área de trabajo en DIP para un panel 1920×1080 a un DPI dado. */
export function workAreaForDpi(percent, origin = { x: 0, y: 0 }) {
  const scale = scaleFactorForDpiPercent(percent);
  return {
    x: origin.x,
    y: origin.y,
    width: Math.round(1920 / scale),
    height: Math.round(1040 / scale),
    scaleFactor: scale,
  };
}

export function clampPositionToWorkArea(pos, workArea, size) {
  const maxX = workArea.x + workArea.width - size.width;
  const maxY = workArea.y + workArea.height - size.height;
  return {
    x: Math.round(clamp(pos.x, workArea.x, Math.max(workArea.x, maxX))),
    y: Math.round(clamp(pos.y, workArea.y, Math.max(workArea.y, maxY))),
  };
}

export function homePositionForAnchor(workArea, anchor, size) {
  const margin = anchor?.marginPx ?? 16;
  const w = size.width;
  const h = size.height;
  const corners = {
    "top-left": { x: workArea.x + margin, y: workArea.y + margin },
    "top-right": { x: workArea.x + workArea.width - w - margin, y: workArea.y + margin },
    "bottom-left": { x: workArea.x + margin, y: workArea.y + workArea.height - h - margin },
    "bottom-right": {
      x: workArea.x + workArea.width - w - margin,
      y: workArea.y + workArea.height - h - margin,
    },
    "center-bottom": {
      x: workArea.x + Math.floor((workArea.width - w) / 2),
      y: workArea.y + workArea.height - h - margin,
    },
  };
  const pos = corners[anchor?.corner] ?? corners["bottom-right"];
  return clampPositionToWorkArea(pos, workArea, size);
}

export function positionIsOnAnyDisplay(position, displays, size) {
  const list = normalizeDisplays(displays);
  const probe = { x: position.x + size.width / 2, y: position.y + size.height / 2 };
  return list.some((d) => pointInRect(probe, d.workArea) || pointInRect(position, d.workArea));
}

export function recoverOffscreenPosition(position, displays, size, fallbackDisplay = null) {
  const list = normalizeDisplays(displays);
  if (position && positionIsOnAnyDisplay(position, list, size)) {
    const host = list.find((d) => pointInRect(
      { x: position.x + size.width / 2, y: position.y + size.height / 2 },
      d.workArea,
    )) ?? list.find((d) => pointInRect(position, d.workArea));
    return {
      position: clampPositionToWorkArea(position, host.workArea, size),
      display: host,
      recovered: false,
    };
  }
  const display = fallbackDisplay ? normalizeDisplay(fallbackDisplay) : findPrimaryDisplay(list);
  return {
    position: homePositionForAnchor(display.workArea, DEFAULT_PRESENCE, size),
    display,
    recovered: true,
  };
}

export function resolvePresenceDisplay({
  mode = "primary",
  displays = [],
  saved = {},
  cursorPoint = null,
  activeWindowBounds = null,
  allowActiveMonitor = false,
} = {}) {
  const list = normalizeDisplays(displays);
  const primary = findPrimaryDisplay(list);
  const resolvedMode = normalizePresenceMode(mode);
  const savedDisplay = findDisplayById(list, saved.displayId);

  if (resolvedMode === "fixed") {
    return savedDisplay ?? primary;
  }

  if (resolvedMode === "active" && allowActiveMonitor) {
    return displayContainingPoint(list, cursorPoint)
      ?? displayForWindowBounds(list, activeWindowBounds)
      ?? savedDisplay
      ?? primary;
  }

  if (resolvedMode === "contextual") {
    return displayForWindowBounds(list, activeWindowBounds)
      ?? displayContainingPoint(list, cursorPoint)
      ?? savedDisplay
      ?? primary;
  }

  return primary;
}

export function resolvePresencePlacement({
  mode = "primary",
  displays = [],
  saved = {},
  cursorPoint = null,
  activeWindowBounds = null,
  allowActiveMonitor = false,
  size = { width: 96, height: 120 },
  anchor = DEFAULT_PRESENCE,
} = {}) {
  const list = normalizeDisplays(displays);
  const display = resolvePresenceDisplay({
    mode,
    displays: list,
    saved,
    cursorPoint,
    activeWindowBounds,
    allowActiveMonitor,
  });
  const resolvedMode = normalizePresenceMode(mode);
  let position;
  let recovered = false;

  if (resolvedMode === "fixed" && saved.position && Number.isFinite(saved.position.x) && Number.isFinite(saved.position.y)) {
    const recoveredPos = recoverOffscreenPosition(saved.position, list, size, display);
    position = recoveredPos.position;
    recovered = recoveredPos.recovered;
    return {
      mode: resolvedMode,
      display: recoveredPos.display,
      workArea: recoveredPos.display.workArea,
      position,
      recovered,
      scaleFactor: recoveredPos.display.scaleFactor,
      stealFocus: false,
    };
  }

  if (resolvedMode === "contextual" && activeWindowBounds) {
    const near = {
      x: activeWindowBounds.x + activeWindowBounds.width - size.width - (anchor.marginPx ?? 16),
      y: activeWindowBounds.y + activeWindowBounds.height - size.height - (anchor.marginPx ?? 16),
    };
    position = clampPositionToWorkArea(near, display.workArea, size);
  } else {
    position = homePositionForAnchor(display.workArea, anchor, size);
  }

  const recoveredPos = recoverOffscreenPosition(position, list, size, display);
  return {
    mode: resolvedMode,
    display: recoveredPos.display,
    workArea: recoveredPos.display.workArea,
    position: recoveredPos.position,
    recovered: recoveredPos.recovered,
    scaleFactor: recoveredPos.display.scaleFactor,
    stealFocus: false,
  };
}

export function persistablePresence(placement, previous = {}) {
  return {
    mode: normalizePresenceMode(placement?.mode ?? previous.mode),
    allowActiveMonitor: previous.allowActiveMonitor === true,
    displayId: placement?.display?.id ?? previous.displayId ?? null,
    position: placement?.position ? { x: placement.position.x, y: placement.position.y } : previous.position ?? null,
    corner: previous.corner ?? DEFAULT_PRESENCE.corner,
    marginPx: previous.marginPx ?? DEFAULT_PRESENCE.marginPx,
    scaleFactor: placement?.scaleFactor ?? previous.scaleFactor ?? 1,
  };
}
