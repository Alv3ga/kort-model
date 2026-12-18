# Kort V1.1 — estabilización Acer (18 dic 2026)

Rama de entrega: `cursor/kort-v1-1-estabilizacion-acer-86dc` (apilada sobre `cursor/kort-v1-1-desktop-experience-11f0` / PR #26).

Correcciones tras auditoría física Gravity en Acer Windows 11 (post PR #25), sin merge a `main` ni despliegue.

## (1) Implementado y verificado en CI / VM

| Ítem | Cambio | Evidencia |
|------|--------|-----------|
| 1 click-through | `clientX/clientY`, `markInteractive`, regiones `WINDOW_UI_RECTS` + controles v1.1 | `tests/kort-v1-1-estabilizacion-acer.test.mjs` |
| 2 solapamiento UI | `.bubble` `bottom: 168px`, `.quick-form` `bottom: 118px` | `tests/windows-recorte-geometry.test.mjs` |
| 3 `KORT_HOME` + salud | `--home` en serve, `waitForKortLoopbackReady` (`/salud` + credencial), reutilizar servidor activo | `tests/kort-v1-1-estabilizacion-acer.test.mjs`, `apps/desktop-windows/lib/kort-home.mjs` |
| 4 visibilidad / alerta | `alwaysOnTop`/`skipTaskbar` usables por defecto, `show()` al arrancar; fixtures personales solo con `KORT_DESKTOP_DEMO_ALERTS` | test alerta discreto sin flag |
| 5 purga app | `purgeData` vs `forget` (lógico); recibo `purga_datos_aplicacion` | `tests/memory-store.test.mjs` |
| 6 credential OS | Windows: `createWindowsDpapiCredentialStore` (DPAPI + KORT1) | `tests/personal-assistant/security.test.mjs` |
| 7 hardening Electron | `will-navigate`, `setWindowOpenHandler`, IPC `senderFrame`, `writeAtomic` settings, entrega `/observador` | inspección de código + test security |
| 8 menores | `untrustedBody`, `engine` en voz, benchmark `--model` / TPS nativo / `gemma3:4b` | tests benchmark + voz |

**Batería ejecutada en VM (18 dic 2026):**

```bash
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs   # 202 pass, 0 fail, 1 skip (DPAPI Windows)
node scripts/harness.mjs                                          # fallos: 0
node scripts/eval-provider-contract.mjs                             # OK
node scripts/benchmark-ollama-acer.mjs --mock --no-write            # OK
```

**Empaquetado Windows real (electron-builder en Linux, objetivo win x64):**

```bash
KORT_SKIP_NSIS=1 node apps/desktop-windows/scripts/build-windows.mjs
```

| Artefacto | Ruta | Tamaño | Firma |
|-----------|------|--------|--------|
| Portable | `dist/desktop-windows/Kort-Desktop-0.1.1-portable-x64.exe` | ~71 MiB | No (CSC_IDENTITY_AUTO_DISCOVERY=false; sin certificado Authenticode) |
| Descomprimido | `dist/desktop-windows/win-unpacked/Kort Desktop.exe` | ~181 MiB | — |

**Manifiesto vs empaquetado:** `prepare-portable.mjs` solo genera `dist/kort-desktop-portable-manifest.json` y prepara `dist/kort-runtime` (no es el `.exe`). El binario portable real lo produce **`build-windows.mjs`** vía `electron-builder` (`electron-builder.yml`). El portable incluye Electron; el núcleo Node (`scripts/kort.mjs`) viaja en `extraResources` y en entorno de desarrollo sigue requiriendo **Node en PATH** para el lanzador unificado `scripts/start-kort-desktop-windows.mjs`.

## (2) Simulado / mock

- Benchmark Ollama en CI (`--mock`).
- STT/TTS y micrófono en desktop (`createVoiceDesktopBridge({ useMocks: true })`).
- Asistente personal Gmail/Calendar: fixtures hasta OAuth humano.
- Credential store DPAPI en VM Linux: test con fail-closed; ruta Windows cubierta en `security.test.mjs` cuando `platform === win32`.

## (3) Pendiente de prueba física en Acer Windows 11

- Click-through real sobre escritorio con `KORT_DESKTOP_CLICK_THROUGH=1` (hit-test con ventana transparente).
- Arranque doble con `start-kort-desktop-windows.mjs` + `KORT_HOME` personalizado.
- Portable `.exe` en Acer: arranque, bandeja, loopback, sin Node externo para el .exe empaquetado.
- `setup-personal-oauth.mjs --apply` con vault DPAPI real y proyecto Google del Founder.
- Purga de memoria: confirmar que el usuario entiende la diferencia entre borrado lógico, purga de datos de la app y **no** destrucción forense SSD/OS.

## Niveles de borrado (contrato)

| Nivel | API / acción | Qué hace | Qué no promete |
|-------|----------------|----------|----------------|
| Borrado lógico | `forget` / «borra el recuerdo» | `estado: borrado`, tombstone; valor en historial | Borrado forense de disco |
| Purga datos app | `purgeData` / «purga el recuerdo» | Sustituye valor en memoria, historial y recibos del id | Borrado a nivel de bloques físicos / TRIM / OS |
| Destrucción forense | — | **Fuera de alcance** de Kort | Borrado certificable de SSD o imagen forense |

## Variables relevantes

- `KORT_HOME` — perfil loopback (credencial, memoria fuera del repo).
- `KORT_DESKTOP_DEMO_ALERTS=1` — permitir cola de alertas desde fixtures sintéticas (chip rojo de demo).
- `KORT_DESKTOP_ALWAYS_ON_TOP`, `KORT_DESKTOP_SKIP_TASKBAR`, `KORT_DESKTOP_CLICK_THROUGH`.

`visualIdentityStatus`: **PENDING_HUMAN_APPROVAL** (sin cambio).