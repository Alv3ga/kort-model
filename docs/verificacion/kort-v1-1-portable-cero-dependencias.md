# Kort v1.1 — Portable Windows cero dependencias (ENCARGO 1)

**Rama:** `cursor/portable-cero-dependencias-06b6` (apilada sobre `cursor/kort-v1-1-estabilizacion-acer-86dc`)  
**Fecha:** 2026-12-18

## Objetivo

`.exe` portable autocontenido (sin Node.js en PATH) y cierre de cuatro defectos: runtime empaquetado, build win32 reproducible, purga/borrado usable, envoltura `untrusted` en fixtures Gmail.

---

## 1) Verificado en CI / VM Linux

| Prueba | Comando | Resultado |
|--------|---------|-----------|
| Unitarios | `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs` | **209 pass**, 1 skip (igual que baseline) |
| Harness | `node scripts/harness.mjs` | **7/7 OK** |
| Contrato proveedor | `node scripts/eval-provider-contract.mjs` | **0 fallos** |
| Benchmark Acer (mock) | `node scripts/benchmark-ollama-acer.mjs --mock --no-write` | **OK** (modo mock) |
| Build portable | `KORT_SKIP_NSIS=1 node apps/desktop-windows/scripts/build-windows.mjs` | **OK** → `dist/desktop-windows/Kort-Desktop-0.1.1-portable-x64.exe` (~71 MB) |
| Árbol empaquetado | Inspección `win-unpacked/resources/` | `app.asar` con shell Electron; `resources/kort-runtime/{src,scripts,data,apps/desktop-windows/lib}` presente y `scripts/kort.mjs` resoluble |
| Runtime aislado | `tests/kort-v1-1-portable-cero-dependencias.test.mjs` | Import dinámico fuera del repo; supervisor con `ELECTRON_RUN_AS_NODE=1` |
| Invocación win32 npm | `win32-npm-invocation.mjs` + test | `cmd.exe /d /s /c` en win32; `npm`/`npx` directo en linux |
| Purga/borrado por ref | tests dedicados | Prefijo ≥8, comillas, ambiguo rechazado; `sesion.json` sin restos tras reabrir |
| Untrusted gmail body | test bridge | `body` plano → `wrapUntrustedData("gmail", …)` |

---

## 2) Simulado (sin hardware Windows físico)

| Escenario | Cómo |
|-----------|------|
| Arranque empaquetado sin Node en PATH | Lógica en `main.mjs` → `initKortRuntimeForElectron` + `ensureKortServeSupervised` con `process.execPath` y `ELECTRON_RUN_AS_NODE=1`; probado con mocks unitarios, no ejecución del `.exe` |
| Resolución de módulos vs `app.asar` | `importKort` apunta a `process.resourcesPath/kort-runtime` cuando `app.isPackaged`; test con `KORT_RUNTIME_ROOT` aislado |
| Cierre limpio del servidor loopback | `stopKortServeSupervisor` en `before-quit` (taskkill en win32); no validado contra procesos reales post-doble-clic |
| Build `npm install` / `electron-builder` en host Windows | Invocación documentada y testeada en lógica; build real ejecutado en Linux cross-compile |

---

## 3) Pendiente de prueba física en Acer Windows 11

| Ítem | Notas |
|------|--------|
| Doble clic en `Kort-Desktop-0.1.1-portable-x64.exe` sin Node instalado | Confirmar ventana + loopback + credencial en `%USERPROFILE%\.kort-local` |
| Salir desde bandeja sin `kort.mjs` huérfano | Administrador de tareas / `tasklist` |
| Ollama local opcional | Sin Ollama debe degradar a `--no-model` como en desarrollo |
| Copiar/pegar IDs en bocadillo | `user-select: text` en `.bubble` |
| Firma Authenticode | Build sin firma (`CSC_IDENTITY_AUTO_DISCOVERY=false`) |

---

## Cambios técnicos (resumen)

- **`kort-runtime-resolver.mjs`**: raíz dev vs `resources/kort-runtime`; `importKort` dinámico en lib y `main-app.mjs`.
- **`kort-serve-supervisor.mjs`**: supervisión del servicio en modo empaquetado.
- **`win32-npm-invocation.mjs`**: evita `EINVAL` de `npm.cmd` en Node 20.12+/22+.
- **`memory-reference.mjs` + `forgetRef` / `purgeDataRef`**: prefijo id ≥8, texto entre comillas; `session.purgeTurnsForMemory` en purga.
- **`unified-acer-bridge.mjs`**: `sample.body` siempre envuelto salvo `untrustedBody` preexistente.

## Limitaciones honestas

- El lanzador repo `scripts/start-kort-desktop-windows.mjs` sigue orientado a desarrollo (Node en PATH + `npm start`); el flujo **cero dependencias** es el **`.exe` empaquetado**.
- Ollama no se empaqueta; el binario portable incluye Electron + núcleo Kort, no modelos LLM.
- NSIS omitido en CI (`KORT_SKIP_NSIS=1`); solo artefacto **portable** generado en esta VM.
- Sin firma de código; SmartScreen puede advertir en primera ejecución.