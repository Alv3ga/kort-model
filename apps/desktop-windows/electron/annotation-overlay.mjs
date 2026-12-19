const KORT_LIGHT = "#DCC28D";
const DEFAULT_OVERLAY_TTL_MS = 8_000;

function boundingRectangleToDip(rect, dpiScale = 1) {
  const scale = Number(dpiScale) > 0 ? Number(dpiScale) : 1;
  const src = rect && typeof rect === "object" ? rect : {};
  return {
    x: Math.round((Number(src.x) || 0) / scale),
    y: Math.round((Number(src.y) || 0) / scale),
    width: Math.max(1, Math.round((Number(src.width) || 0) / scale)),
    height: Math.max(1, Math.round((Number(src.height) || 0) / scale)),
  };
}

function computeOverlayAnnotation({
  boundingRectangle,
  dpiScale = 1,
  label = "",
  ttlMs = DEFAULT_OVERLAY_TTL_MS,
  now = Date.now(),
} = {}) {
  const dip = boundingRectangleToDip(boundingRectangle, dpiScale);
  return {
    token: "kort-light",
    color: KORT_LIGHT,
    ring: dip,
    label: String(label ?? "").slice(0, 42),
    clickThrough: true,
    readOnly: true,
    ttlMs,
    expiresAt: now + ttlMs,
  };
}

function overlayExpired(annotation, now = Date.now()) {
  if (!annotation) return true;
  return now >= Number(annotation.expiresAt);
}

const OVERLAY_HTML = `<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <style>
      html, body { margin: 0; background: transparent; overflow: hidden; }
      #ring {
        position: absolute;
        box-sizing: border-box;
        border: 2px solid ${KORT_LIGHT};
        border-radius: 10px;
        box-shadow: 0 0 0 1px rgba(220, 194, 141, 0.35);
        pointer-events: none;
      }
      #label {
        position: absolute;
        left: 0;
        top: -18px;
        color: ${KORT_LIGHT};
        font: 11px/1.2 sans-serif;
        white-space: nowrap;
        pointer-events: none;
      }
    </style>
  </head>
  <body>
    <div id="ring"><span id="label"></span></div>
    <script>
      window.kortOverlayPaint = function (ann) {
        const ring = document.getElementById("ring");
        const label = document.getElementById("label");
        ring.style.left = ann.ring.x + "px";
        ring.style.top = ann.ring.y + "px";
        ring.style.width = ann.ring.width + "px";
        ring.style.height = ann.ring.height + "px";
        label.textContent = ann.label || "";
      };
    </script>
  </body>
</html>`;

function createMemoryWindow() {
  const state = {
    visible: false,
    ignoreMouse: false,
    annotation: null,
    destroyed: false,
  };
  return {
    state,
    setIgnoreMouseEvents(ignore) {
      state.ignoreMouse = Boolean(ignore);
    },
    showInactive() {
      state.visible = true;
    },
    hide() {
      state.visible = false;
    },
    close() {
      state.destroyed = true;
      state.visible = false;
    },
    isDestroyed() {
      return state.destroyed;
    },
    paint(annotation) {
      state.annotation = annotation;
    },
  };
}

/**
 * Overlay de solo lectura, click-through. En CI usa ventana en memoria.
 * En Electron real: BrowserWindow transparente + setIgnoreMouseEvents(true, { forward: true }).
 */
export function createAnnotationOverlay(options = {}) {
  const ttlMs = options.ttlMs ?? DEFAULT_OVERLAY_TTL_MS;
  const nowFn = options.now ?? (() => Date.now());
  let ttlTimer = null;
  let current = null;
  let windowRef = options.window ?? null;

  function ensureWindow() {
    if (windowRef && !windowRef.isDestroyed?.()) return windowRef;
    if (typeof options.createWindow === "function") {
      windowRef = options.createWindow();
      return windowRef;
    }
    if (options.BrowserWindow) {
      const win = new options.BrowserWindow({
        transparent: true,
        frame: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        focusable: false,
        hasShadow: false,
        fullscreen: true,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      win.setIgnoreMouseEvents(true, { forward: true });
      win.setAlwaysOnTop(true, "screen-saver");
      const html = `data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_HTML)}`;
      void win.loadURL(html);
      windowRef = {
        raw: win,
        setIgnoreMouseEvents: (ignore, opts) => win.setIgnoreMouseEvents(ignore, opts),
        showInactive: () => win.showInactive(),
        hide: () => win.hide(),
        close: () => {
          if (!win.isDestroyed()) win.close();
        },
        isDestroyed: () => win.isDestroyed(),
        paint: (annotation) => {
          const js = `window.kortOverlayPaint && window.kortOverlayPaint(${JSON.stringify(annotation)})`;
          void win.webContents.executeJavaScript(js).catch(() => {});
        },
      };
      windowRef.setIgnoreMouseEvents(true, { forward: true });
      return windowRef;
    }
    windowRef = createMemoryWindow();
    windowRef.setIgnoreMouseEvents(true, { forward: true });
    return windowRef;
  }

  function clearTtl() {
    if (ttlTimer) {
      clearTimeout(ttlTimer);
      ttlTimer = null;
    }
  }

  function clear(reason = "clear") {
    clearTtl();
    current = null;
    const win = windowRef;
    if (win && !win.isDestroyed?.()) {
      win.hide?.();
    }
    return { cleared: true, reason, annotation: null };
  }

  function show(input = {}) {
    const win = ensureWindow();
    win.setIgnoreMouseEvents(true, { forward: true });
    const annotation = computeOverlayAnnotation({
      boundingRectangle: input.boundingRectangle,
      dpiScale: input.dpiScale ?? 1,
      label: input.label ?? "",
      ttlMs: input.ttlMs ?? ttlMs,
      now: nowFn(),
    });
    current = annotation;
    win.paint?.(annotation);
    win.showInactive?.();
    clearTtl();
    ttlTimer = setTimeout(() => {
      if (overlayExpired(current, nowFn())) clear("ttl");
    }, annotation.ttlMs);
    ttlTimer.unref?.();
    return annotation;
  }

  return {
    token: "kort-light",
    color: KORT_LIGHT,
    show,
    clear,
    getAnnotation() {
      if (overlayExpired(current, nowFn())) {
        clear("ttl");
        return null;
      }
      return current;
    },
    isClickThrough() {
      const win = windowRef;
      if (!win) return true;
      return win.state ? win.state.ignoreMouse === true : true;
    },
    destroy() {
      clear("destroy");
      if (windowRef && !windowRef.isDestroyed?.()) windowRef.close?.();
      windowRef = null;
    },
  };
}

export { OVERLAY_HTML, KORT_LIGHT };
