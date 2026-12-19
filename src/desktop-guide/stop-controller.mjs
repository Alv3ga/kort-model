import { STOP_BUDGET_MS } from "./overlay-geometry.mjs";

/**
 * STOP humano inmediato: limpia overlay y aborta el paso en curso.
 * Presupuesto: < 100 ms.
 */
export function createGuideStopController(options = {}) {
  const overlay = options.overlay ?? null;
  const abortables = new Set(options.abortables ?? []);
  let stopped = false;
  let lastStop = null;
  let escapeArmedAt = 0;
  const doubleEscapeWindowMs = options.doubleEscapeWindowMs ?? 450;

  function abortAll() {
    for (const item of abortables) {
      try {
        item.abort?.();
      } catch {
        /* fail-closed */
      }
    }
  }

  function stop(reason = "STOP") {
    const t0 = Date.now();
    stopped = true;
    overlay?.clear?.(reason);
    abortAll();
    const elapsedMs = Date.now() - t0;
    lastStop = {
      ok: true,
      reason,
      elapsedMs,
      withinBudget: elapsedMs < STOP_BUDGET_MS,
      overlayCleared: overlay?.getAnnotation?.() == null,
    };
    return lastStop;
  }

  return {
    isStopped() {
      return stopped;
    },
    lastStop() {
      return lastStop;
    },
    registerAbortable(item) {
      abortables.add(item);
      return () => abortables.delete(item);
    },
    reset() {
      stopped = false;
      lastStop = null;
    },
    stop,
    signalStop(reason = "STOP") {
      return stop(reason);
    },
    /**
     * Doble Escape: el segundo Escape dentro de la ventana dispara STOP.
     * @returns {{ armed: boolean, stopped: boolean, result?: object }}
     */
    noteEscape(now = Date.now()) {
      if (escapeArmedAt && now - escapeArmedAt <= doubleEscapeWindowMs) {
        escapeArmedAt = 0;
        return { armed: false, stopped: true, result: stop("double_escape") };
      }
      escapeArmedAt = now;
      return { armed: true, stopped: false };
    },
    noteShortcut(accelerator) {
      const key = String(accelerator ?? "");
      if (key === "Control+Alt+Escape" || key === "Ctrl+Alt+Escape" || key === "CommandOrControl+Alt+Escape") {
        return stop("ctrl_alt_escape");
      }
      return null;
    },
  };
}

export { STOP_BUDGET_MS };
