# MISIÓN 02 — Verificación identidad y animaciones de Kort

## 1. Verificado en CI / VM (2026-12-18)

| Comando | Resultado |
|---------|-----------|
| `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs` | **260 pass**, **1 skip** (DPAPI Windows), **0 fail** — total declarado **261** pruebas |
| `node --test tests/kort-mision-02-identity.test.mjs` | **11 pass**, **0 fail** |
| `node scripts/harness.mjs --mock` | 7 casos, 0 fallos |
| `node scripts/eval-provider-contract.mjs` | OK |
| `node scripts/benchmark-ollama-acer.mjs --mock --no-write` | OK |
| `node scripts/verify-kort-identity-visual.mjs` | `dist/kort-identity-visual/mediciones.json` generado |
| Regresión `../../../src/` en `electron/` y `lib/` | **0 coincidencias** |

### Capturas PNG

- **0 PNG** generados en esta VM (`screenshots.reason`: `playwright_not_installed` / sin Chromium operativo para Playwright).
- Verificación visual **real** en VM: contrato CSS (6 `@keyframes` diferenciados), clases `kort-motion--*`, `mediciones.json` con 18 celdas (6 estados × 3 superficies), bounding boxes nominales sin solape esperado.

### Harness manual

Abrir en navegador (repo local):

`apps/desktop-windows/visual-harness/kort-identity-harness.html`

Cuadrícula interactiva + conmutador de movimiento reducido.

### Sincronización renderer

Tras editar `src/kort-identity/`:

`node apps/desktop-windows/scripts/sync-kort-identity-renderer.mjs`

(La copia en `renderer/kort-identity/` está versionada para Electron CSP `script-src 'self'`.)

## 2. Simulado / pendiente de assets originales

- `visualIdentityStatus` permanece **`PENDING_HUMAN_APPROVAL`** (sin cambio).
- Sprites PNG en `apps/desktop-windows/assets/kort-original/sprites/` (incl. `ejecucion.png`) **no están en el repo**; UI usa fallback provisional del Web Component + placeholder CSS.
- SHA-256 opcional del manifiesto: listo vía `MANIFEST.json` + `resolveAvatarAssetBundle`; verificación de hash al copiar assets queda para el flujo humano (Alberto / ChatGPT).
- Decisión pendiente: importar `kort-hero-tight.png` o sheet de 6 estados aprobados.

## 3. Verificación física Acer Windows 11

1. Rama con PR MISIÓN 02, `npm start` en `apps/desktop-windows`.
2. Confirmar protocolo `kort-asset://` carga sprites cuando existan archivos bajo `assets/kort-original/`.
3. Enviar mensaje rápido: transición **pensamiento → ejecucion → respuesta/conversacion** y animaciones visibles en ventana flotante.
4. Activar *Configuración → Accesibilidad → Efectos visuales* (reducir animaciones) o `KORT_DESKTOP_REDUCED_MOTION=1`.
5. Abrir harness HTML y validar diferenciación perceptible entre los 6 estados en las 3 superficies.
6. Ejecutar `node scripts/verify-kort-identity-visual.mjs` con Playwright/Chromium instalado localmente si se desean PNG de evidencia.

## Componentes entregados

- `src/kort-identity/` — estados, tokens, CSS, `<kort-avatar>`
- `apps/desktop-windows/lib/kort-asset-protocol.mjs` + registro en `electron/main.mjs` / `main-app.mjs`
- Estado motor **`ejecucion`** en companion, manifiesto y adaptador de sprites
- `apps/desktop-windows/renderer/app.js` — `avatarSpriteEl` + `<kort-avatar>`
- `tests/kort-mision-02-identity.test.mjs`
- `scripts/verify-kort-identity-visual.mjs`