# Verificación: recorte ventana Windows (Fase 1 v15)

## Problema

La ventana transparente `360×320` se posicionaba con `companion + offset (−132, −296)` sin acotar al `workArea`. En `bottom-right` sobre `1920×1040`, el borde derecho desbordaba **+116 px**, recortando bocadillo y formulario (`overflow: hidden`).

## Cálculo de geometría

1. **Ideal:** `idealWindow = companionTopLeft + COMPANION_TO_WINDOW_OFFSET`.
2. **Ventana:** `bounds = clampWindowBoundsToWorkArea(ideal, workArea)` — caja `360×320` estrictamente dentro del `workArea` (incluye `workArea.x/y` ≠ 0).
3. **Compensación UI:** `desiredOffset = ideal − bounds`; `layoutOffset = constrainLayoutOffset(desiredOffset)` para que avatar (`96×110`), bocadillo (peor caso `336×120`) y formulario (`344×44`) queden en `0..360 × 0..320` tras `translate` en `.app`.
4. **Renderer:** IPC `kort:view.windowLayout.layoutOffset` → `transform: translate(...)` en `app.js`. Click-through usa el mismo offset en `computeInteractiveRegions`.

Módulo puro: `apps/desktop-windows/lib/window-geometry.mjs`. Cambio de DPI: `screen.on("display-metrics-changed")` → `setMonitors` + resync.

## Hardening #21

Sin cambios en `webPreferences`: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`.

## Tests

```bash
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
node scripts/harness.mjs
node scripts/eval-provider-contract.mjs
```

Suite dedicada: `tests/windows-recorte-geometry.test.mjs` (anclajes, 100 % / 150 % DPI, 1280×720, multimonitor, arrastre en bordes, invariante cero recorte).

**Última ejecución local:** 157 pass, 0 fail, 1 skip (Windows DPAPI); harness `fallos: 0`; eval-provider `fallos: 0`.