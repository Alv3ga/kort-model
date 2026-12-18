export { loadDesktopConfig, withModel } from "./desktop-config.mjs";
export {
  createPlaceholderVisualSpec,
  computeInteractiveRegions,
  pointInRegions,
  bubbleAndQuickFormSeparated,
} from "./placeholder-visual.mjs";
export { resolveKortHome, probeKortSalud, waitForKortLoopbackReady } from "./kort-home.mjs";
export { resolveAlertLevel, ALERT_LEVELS } from "./progressive-alerts.mjs";
export { buildOllamaProvider, probeOllamaOrOffline, kortServeArgsForOllama } from "./ollama-runtime.mjs";
export { createKortLoopbackClient } from "./kort-loopback-client.mjs";
export { createSettingsStore } from "./persist-settings.mjs";
export { createCompanionController } from "./companion-controller.mjs";
export {
  computeWindowPlacement,
  idealWindowBounds,
  clampWindowBoundsToWorkArea,
  constrainLayoutOffset,
  DESKTOP_WINDOW_SIZE,
  WINDOW_UI_RECTS,
  layoutUiRectsWithOffset,
  rectFullyInside,
  windowBoundsInsideWorkArea,
} from "./window-geometry.mjs";