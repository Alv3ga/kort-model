# Consolidación selectiva Kort Desktop (PR #34 + PR #36 sobre base #35)

**Rama:** `cursor/kort-desktop-consolidacion-34-36-d50d`  
**Base:** `feat/kort-mission-01-operational-contract` (PR #35, `02dc5c88`)  
**Fuentes comparadas:** PR #34 (`c5201648`), PR #36 (`29e4f994`), referencia PR #26 (`8452f33b`)

## Tabla de decisión — archivos solapados

| Archivo | PR #34 | PR #36 | PR #35 (base) | Decisión en consolidación |
|---------|--------|--------|---------------|---------------------------|
| `apps/desktop-windows/lib/avatar-assets.mjs` | `kort-asset://`, `sprite_ejecucion`, sin companion-v1 | `resolveCompanionV1Bundle`, rutas SVG renderer | Solo manifiesto original + sprites PNG | **Fusión:** companion-v1 (#36) + `kort-asset://` y `ejecucion` (#34); fallback `companion_v1_svg` cuando falta PNG |
| `apps/desktop-windows/renderer/index.html` | CSP `img-src kort-asset:`, `<kort-avatar>`, sin controles misión | Casita SVG, misión, 17 IDs, glow/ring | Misma geometría misión #35 | **Fusión:** shell #36 (17 IDs, misión, casita) + CSP ampliada + `<kort-avatar>` (#34) |
| `apps/desktop-windows/renderer/styles.css` | Motion shell `ejecucion`, kort-avatar embed | GPU 60fps, burbuja scroll, misión-running | Placeholder provisional | **Primario #36** + reglas `state-ejecucion` y `.kort-avatar-embed` (#34) |
| `apps/desktop-windows/renderer/app.js` | WC `kort-avatar`, `normalizeToCanonical`, sprite `kort-asset` | `bindDesktopShell`, progreso misión, drag workArea, companion-v1 paths | IPC misión approve/cancel | **Fusión:** motor UI #36 + cableado identidad #34; misión #35 intacta |

## Integrado desde PR #34 (sin revertir misión #35)

- `src/kort-identity/` (6 estados + `aparicion`/`regreso`, tokens, CSS `prefers-reduced-motion`, WC).
- Copia renderer sincronizada vía `scripts/sync-kort-identity-renderer.mjs` → `renderer/kort-identity/` (sin `../../../src/` en runtime empaquetado).
- `apps/desktop-windows/lib/kort-asset-protocol.mjs` confinado a `assets/kort-original/`.
- Registro Electron: `registerSchemesAsPrivileged` + `protocol.handle("kort-asset")` (**sin** eliminar IPC de misión).
- Estado motor `ejecucion` en `src/desktop-companion/*` y entrada `sprite_ejecucion` en `MANIFEST.json`.
- `tests/kort-mision-02-identity.test.mjs`, harness `visual-harness/kort-identity-harness.html`.

## Integrado desde PR #36

- SVG `apps/desktop-windows/assets/companion-v1/*.svg` + `casita.svg`.
- `renderer/preview.html`, `tests/desktop-companion-visual.test.mjs`, `tests/capture-preview-states.mjs`.
- PNG en `apps/desktop-windows/assets/preview-captures/` (heredados de #36; ver capturas abajo).
- `placeholder-visual.mjs` alineado con companion-v1.

## PR #26 (`8452f33b`) — ya en base vs pendiente

| Tema PR #26 | En base #35 / línea posterior | Pendiente útil |
|-------------|----------------------------------|----------------|
| electron-builder portable/NSIS + `build-windows.mjs` | Presente en `apps/desktop-windows/` | Validación de artefacto `.exe` en Acer físico |
| MANIFEST avatar original + adaptador fallback | Presente; consolidación añade `ejecucion` + protocolo seguro (#34) | Colocar PNG reales en `assets/kort-original/` tras aprobación humana |
| Estados v1.1 (curiosidad, documento, PTT, bocadillo compacto) | Cubierto por motor + tests `kort-v1-1-desktop-experience` | — |
| Bandeja del sistema / `closeToTray` | `electron/main-app.mjs` + `tray-icon.mjs` | Menú y tooltip en sesión real Windows |
| Aparición sobre otras apps (`alwaysOnTop`) | `desktop-config` + ventana frameless | Comportamiento con juegos fullscreen en Acer |
| Recepción documentos (drop) | `app.js` + `receiveDocument` en companion | Hash SHA-256 en pipeline de documentos reales (si aplica política producto) |
| Persistencia cifrada ajustes | `persist-settings.mjs` + `userData` | Auditar DPAPI / cifrado en máquina objetivo |

PR #26 **no** se fusiona tal cual: su diff histórico diverge de la pila misión-01; la base actual ya incorpora la experiencia v1.1 operativa.

## Reglas inviolables comprobadas (CI/VM)

| Regla | Estado |
|-------|--------|
| `sandbox: true`, `will-navigate`, `setWindowOpenHandler` | Sin cambios destructivos en `main-app.mjs` |
| `assertTrustedIpcSender` en IPC | Conservado |
| `visualIdentityStatus: PENDING_HUMAN_APPROVAL` | En bundles avatar y WC |
| Loopback `127.0.0.1` | Sin alteración en cliente Kort |
| Cero `../../../src/` en `electron/` y `lib/` | `grep` limpio (solo comentario en script sync) |
| `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs` | **100 % PASS** en VM consolidación |

## Verificación por capa

### (1) Verificado en CI / VM

- Suite Node completa (incluye `kort-mision-02-identity`, `desktop-companion-visual`, `kort-mission-01-contract`, misión chat desktop).
- Contrato 17 IDs DOM, geometría `360×320`, separación bocadillo/formulario (`placeholder-visual` + tests).
- Path traversal `kort-asset://` rechazado (fail-closed).

### (2) Simulado / pendiente de assets originales

- Sprites PNG en `assets/kort-original/sprites/` (incl. `ejecucion.png`) **no están en repo**; UI usa companion-v1 SVG + motion del WC.
- **Capturas PNG:** el script `tests/capture-preview-states.mjs` requiere `playwright`; en esta VM **no** está instalado (0 deps npm nuevas → no se regeneraron). Se conservan los PNG traídos de PR #36 en `preview-captures/`.

### (3) Verificación física Acer Windows 11 (pendiente humano)

- Arranque portable, bandeja, click-through, arrastre dentro de `workArea`.
- Aprobación/cancelación de misión en burbuja real.
- `prefers-reduced-motion` del SO vs flag `KORT_DESKTOP_REDUCED_MOTION`.
- Carga de PNG originales vía `kort-asset://` cuando existan en disco.

## Comandos útiles

```bash
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
node apps/desktop-windows/scripts/sync-kort-identity-renderer.mjs
# En máquina con Playwright ya instalado en el proyecto:
node tests/capture-preview-states.mjs
```