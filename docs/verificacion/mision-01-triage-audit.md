# Triage de auditoría npm (`apps/desktop-windows/package-lock.json`) — Misión 01

Verificado el 2026-12-18 con `npm audit --package-lock-only --json` sobre el estado base `35a1435c` (PR #33). **No se ejecutó `npm audit fix --force` ni se alteraron dependencias.**

## Resumen
- **Núcleo `kort-model` (`src/`, `scripts/`, `tests/`)**: **0 dependencias npm** (Node.js ESM puro + `node:sqlite`/`node:crypto`). Exposición: **0 hallazgos**.
- **`apps/desktop-windows`**: **24 hallazgos** en el lockfile (`1 critical`, `12 high`, `11 moderate`, `0 low`) sobre **417 paquetes `devDependencies`** originados en únicamente 2 dependencias directas de desarrollo: `electron@^33.2.0` y `electron-builder@^25.1.8`.

## Clasificación por impacto real
| Severidad | Paquete(s) raíz | Cadena | Exposición en runtime Windows | Decisión |
| :--- | :--- | :--- | :--- | :--- |
| **Critical (1)** | `tar` (`<=8.0.1`) | `electron-builder` → `app-builder-lib` / `cacache` / `node-gyp` / `@electron/rebuild` | **Solo build-time** (empaquetado local). No se ejecuta dentro del binario portable final ni procesa archivos externos no confiables. | Diferir a PR dedicado de subida de `electron-builder` v26 (`SemVerMajor`) con verificación del portable Windows. |
| **High (12)** | `electron` (`^33.2.0`), `extract-zip`, `app-builder-lib`, `builder-util-runtime`, `electron-builder`, etc. | `electron` y `electron-builder` | `electron-builder` y `builder-util-runtime`/`app-builder-lib` (`AppImage`/updater) no se usan en el runtime Windows (sin auto-updater). `electron@33` sí forma parte del shell de escritorio, pero corre con `sandbox: true`, `contextIsolation: true` y loopback estricto `127.0.0.1`. | Planificar PR separado y probado de upgrade `electron` (major) + smoke test físico en Acer; nunca `--force`. |
| **Moderate (11)** | `glob`, `minimatch`, `rimraf`, `archiver`, `zip-stream`, `@electron/asar`, `@electron/universal`, `make-fetch-happen`, `config-file-ts`, `@npmcli/move-file` | Transitorias de `electron-builder` | **Solo build-time**. | Se resuelven al actualizar `electron-builder` en PR dedicado. |

## Conclusión de triage
- **Bloqueante para Misión 01:** No. El núcleo `kort-model` y el contrato operativo tienen **0 dependencias npm**.
- **Acción recomendada:** Mantener intacto `apps/desktop-windows/package-lock.json` en esta rama y abrir posteriormente una tarea acotada de actualización mayor (`electron` + `electron-builder`) validando el build portable Windows.
