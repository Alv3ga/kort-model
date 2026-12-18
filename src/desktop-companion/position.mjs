import { DEFAULT_COMPANION_SIZE, DEFAULT_HOME_ANCHOR } from "./constants.mjs";

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * @typedef {{ index: number, x: number, y: number, width: number, height: number }} MonitorRect
 * @typedef {{ x: number, y: number, width: number, height: number }} WorkArea
 */

/**
 * Coordenadas de ancla en el espacio virtual (multi-monitor).
 * @param {WorkArea} workArea
 * @param {{ corner: string, marginPx: number }} anchor
 * @param {{ width: number, height: number }} size
 */
export function homePositionForAnchor(workArea, anchor, size = DEFAULT_COMPANION_SIZE) {
  const margin = anchor.marginPx ?? 0;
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
  const pos = corners[anchor.corner] ?? corners["bottom-right"];
  return clampPositionToWorkArea(pos, workArea, size);
}

export function clampPositionToWorkArea(pos, workArea, size = DEFAULT_COMPANION_SIZE) {
  const maxX = workArea.x + workArea.width - size.width;
  const maxY = workArea.y + workArea.height - size.height;
  return {
    x: clamp(pos.x, workArea.x, maxX),
    y: clamp(pos.y, workArea.y, maxY),
  };
}

export function resolveMonitorWorkArea(monitors, monitorIndex) {
  if (!monitors?.length) {
    return { x: 0, y: 0, width: 1920, height: 1080 };
  }
  const idx = clamp(monitorIndex, 0, monitors.length - 1);
  const m = monitors[idx];
  return m.workArea ?? { x: m.x, y: m.y, width: m.width, height: m.height };
}

export function createPositionManager(options = {}) {
  const size = options.size ?? DEFAULT_COMPANION_SIZE;
  let homeAnchor = { ...DEFAULT_HOME_ANCHOR, ...options.homeAnchor };
  let monitors = options.monitors ?? [
    { index: 0, x: 0, y: 0, width: 1920, height: 1080, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
  ];
  let position = homePositionForAnchor(
    resolveMonitorWorkArea(monitors, homeAnchor.monitorIndex),
    homeAnchor,
    size,
  );
  let dragging = false;

  return {
    getPosition: () => ({ ...position }),
    getHomeAnchor: () => ({ ...homeAnchor }),
    getSize: () => ({ ...size }),
    setMonitors(next) {
      monitors = next.map((m, index) => ({ index, ...m }));
      const workArea = resolveMonitorWorkArea(monitors, homeAnchor.monitorIndex);
      position = clampPositionToWorkArea(position, workArea, size);
      return { ...position };
    },
    setHomeAnchor(partial) {
      homeAnchor = { ...homeAnchor, ...partial };
      return { ...homeAnchor };
    },
    snapToHome() {
      const workArea = resolveMonitorWorkArea(monitors, homeAnchor.monitorIndex);
      position = homePositionForAnchor(workArea, homeAnchor, size);
      return { ...position };
    },
    /** Movimiento libre en pantalla (respeta área de trabajo del monitor actual). */
    moveTo(x, y) {
      const workArea = resolveMonitorWorkArea(monitors, homeAnchor.monitorIndex);
      position = clampPositionToWorkArea({ x, y }, workArea, size);
      return { ...position };
    },
    moveBy(dx, dy) {
      return this.moveTo(position.x + dx, position.y + dy);
    },
    setDragging(active) {
      dragging = Boolean(active);
      return dragging;
    },
    isDragging: () => dragging,
    isAtHome(epsilon = 1) {
      const workArea = resolveMonitorWorkArea(monitors, homeAnchor.monitorIndex);
      const home = homePositionForAnchor(workArea, homeAnchor, size);
      return Math.abs(position.x - home.x) <= epsilon && Math.abs(position.y - home.y) <= epsilon;
    },
    /**
     * Paso de regreso suave hacia la casita (easing lineal por frames).
     * @returns {{ done: boolean, position: { x: number, y: number } }}
     */
    stepReturnHome({ stepPx = 24, reducedMotion = false } = {}) {
      const workArea = resolveMonitorWorkArea(monitors, homeAnchor.monitorIndex);
      const home = homePositionForAnchor(workArea, homeAnchor, size);
      if (reducedMotion || stepPx <= 0) {
        position = { ...home };
        return { done: true, position: { ...position } };
      }
      const dx = home.x - position.x;
      const dy = home.y - position.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= stepPx) {
        position = { ...home };
        return { done: true, position: { ...position } };
      }
      const scale = stepPx / dist;
      position = {
        x: position.x + dx * scale,
        y: position.y + dy * scale,
      };
      return { done: false, position: { ...position } };
    },
  };
}