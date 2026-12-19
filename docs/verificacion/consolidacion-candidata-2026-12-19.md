# Consolidación candidata v1 — 19 de diciembre de 2026

Inventario para la auditoría independiente de Antigravity. Rama: `cursor/kort-consolidacion-candidata-v1-e235`. Base alineada: PR #41 `cursor/kort-integrada-v2-assets-wealthos-dae0` (`b220ce6fbed8b807288e4ec30006979d6f543c5e`). No fusionar. Sin datos personales reales ni credenciales reales.

## 1. Punto de partida y comparación

| Referencia | SHA / rama | Relación con esta candidata |
|------------|------------|-----------------------------|
| `main` | `68e0134` (merge PR #25) | Ancestro común `aa4b72b`. `main` no contiene V2, RAG cableado, PNG originales ni puente WealthOs #131. |
| PR #37 | `d21ce01` desktop consolidado | Ya integrado en la línea de PR #39/#41. |
| PR #38 | `5ffadb4` director / Kortia | Ya integrado en PR #39/#41. El motor fiscal local de Kortia quedó sustituido por el puente WealthOs. |
| PR #39 | `c45d309` integrada 37+38 | Base de PR #41. |
| PR #41 | `b220ce6f` PNG + WealthOs `127.0.0.1:4319` | Tip de partida. Puente loopback preservado. |
| PR #42 | `8d0c6d5a` Kort Lab v1 | Línea `lab/evaluacion-longitudinal-v1`. Aporta el hallazgo físico Acer (`think: false` en Qwen3/Qwen3.5). El laboratorio no se copia como segundo producto. |
| `cursor/kort-v2-1-rag-conectores-jobs-7eda` | PR RAG/conectores/jobs | Módulos ya presentes en el árbol de #41, pero desconectados del runtime diario. |
| `cursor/kort-v2-1-cierre-cableado-pulido-fe36` | cierre v2.1 | i18n y persistencia RAG; el serve diario de #41 no abría esos módulos. |

`git branch -a` muestra además ramas históricas (`v1.1`, Acer unificado, OAuth, portable). Sus invariantes de seguridad (loopback, allowlist fail-closed, sandbox Electron) ya estaban en #41.

## 2. Qué estaba perdido o desconectado en `b220ce6f`

Los ficheros existían; el ejecutable diario (`scripts/kort.mjs --serve` y Kort Desktop) no los abría.

| Capacidad | En árbol #41 | Cableado en conversación / `--serve` / Desktop | Acción en esta candidata |
|-----------|--------------|-----------------------------------------------|--------------------------|
| RAG / lectura local `.txt` `.md` `.pdf` | `src/rag/*` + tests | No | `openDailyCapabilities` + intents `indexa documentos locales` / `busca en documentos …` + `POST /documentos/buscar` |
| Gmail solo lectura, OAuth del propietario | adaptadores fixture + HTTP readonly | Intent `external` solo rechazaba mutaciones | Intent `lee mi correo` + `GET /correo`. Default: fixtures sintéticos |
| Calendar solo lectura | adaptadores fixture + HTTP readonly | No | Intent `lee mi agenda` + `GET /agenda`. Default: fixtures |
| Trabajos persistentes | `src/jobs/kort-jobs.mjs` usado por misiones | Sin listado de usuario ni `listJobs` | `listJobs` + intent `trabajos persistentes` + `GET /trabajos` |
| Enrutado de modelos | `think: false` ya en `ollama-client`; default `qwen3.5:4b`; router opt-in; sin `keep_alive` | Parcial | Primario `qwen3:8b`, fallback co-residente `qwen3.5:4b`, `keep_alive` `5m` (se rechaza `-1`), router diario activo salvo `KORT_MODEL_ROUTER=0` |
| Identidad visual | PNG originales + `kort-asset://motion/*.png` + un renderer `kort-motion.mjs` | Parcial: `ejecucion` caía a `reposo`; fallback PLACEHOLDER; tres capas | Cierre 19/12: un solo renderer sobre `kort-asset://motion/*.png`; `ejecucion` aliasa pensamiento |
| Puente WealthOs PR #131 | `127.0.0.1:4319` `/api/kort/*` | Sí | Se conserva. El cálculo fiscal sigue en WealthOs |

PR #42 permanece en su rama de laboratorio. Esta candidata incorpora el hallazgo (`think: false`, presupuesto de generación ya existente) al cliente Ollama del producto.

## 3. Grafo de módulos (núcleo único)

```
Kort Desktop (apps/desktop-windows)
  electron/main-app.mjs
    kort-serve-supervisor → scripts/kort.mjs --serve
    kort-asset:// → assets/kort-original/motion/*.png
    renderer/kort-motion.mjs          (único renderer de movimiento)
    lib/ollama-runtime.mjs            → createDailyOllamaProvider

scripts/kort.mjs --serve  (127.0.0.1:8794)
  src/conversation.mjs
  src/runtime/daily-capabilities.mjs  (cableado, no motor nuevo)
    src/rag/local-rag.mjs
    src/personal-assistant/adapters/gmail/*
    src/personal-assistant/adapters/calendar/*
    src/jobs/kort-jobs.mjs
  src/mission/*                       (director, FOL, WealthOs)
    wealthos-invoice-contract.mjs     → 127.0.0.1:4319
  src/model-provider.mjs
    src/model-router.mjs              qwen3:8b → qwen3.5:4b
    src/ollama-client.mjs             think:false, keep_alive=5m, loopback :11434
```

Dependencias de seguridad que no se relajan: allowlist de solo lectura, `wrapUntrustedData`, RAG con raíces autorizadas, Ollama y WealthOs solo en loopback, Google live bloqueado sin almacén de credenciales, fixtures por defecto.

## 4. Capacidades recuperadas vs verificadas vs pendientes

| Capacidad | Recuperada en código | Verificada en VM / CI | Pendiente Acer Windows 11 |
|-----------|----------------------|------------------------|---------------------------|
| RAG local allowlist | Sí | Tests de ingesta/búsqueda + persistencia de jobs/RAG en tmp | PDF reales, embeddings `nomic-embed-text`, carpetas del usuario |
| Gmail readonly | Sí (fixtures) | Lectura de fixtures; live sin almacén permanece en fixtures | OAuth real `gmail.readonly` con DPAPI |
| Calendar readonly | Sí (fixtures) | Lectura de fixtures y conflictos sintéticos | OAuth real `calendar.readonly` |
| Jobs persistentes | Sí | Crear, listar, reabrir el mismo `--home` | SQLite en disco + reinicio del portable |
| Enrutado 8B/4B + `think: false` + `keep_alive` | Sí | Mocks `/api/tags` y cuerpo `/api/chat` | Latencia, VRAM y co-residencia reales en Acer 8 GB |
| PNG `kort-asset://motion/*.png` | Unificado; `ejecucion` mapeado | Tests de protocolo, motion y cierres | DPI y bandeja en Acer |
| WealthOs `127.0.0.1:4319` | Ya en #41, conservado | Doble de contrato 200/401/403/409/503 | WealthOs Tauri + Lucía abiertos |
| Portable Windows | Pipeline existente | `Kort-Desktop-0.1.1-portable-x64.exe` generado en esta VM | Doble clic, SmartScreen, Ollama real |

## 5. Verificación de esta VM (19 dic 2026)

| Comando | Resultado |
|---------|-----------|
| `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs` | **310 tests, 309 pass, 1 skipped, 0 fail** |
| `node --test tests/kort-consolidacion-candidata.test.mjs` | pass |
| `node --test tests/kort-auditoria-cierres-2026-12-19.test.mjs` | pass |
| `node scripts/harness.mjs` | 7/7 |
| `node scripts/eval-provider-contract.mjs` | fallos 0 |
| `node scripts/benchmark-ollama-acer.mjs --mock --no-write` | mock OK |
| `KORT_SKIP_NSIS=1 CSC_IDENTITY_AUTO_DISCOVERY=false node apps/desktop-windows/scripts/build-windows.mjs` | portable generado; sync de identidad ejecutado |

Artefacto VM (no se versiona; `dist/` está en `.gitignore`):

- Ruta: `dist/desktop-windows/Kort-Desktop-0.1.1-portable-x64.exe`
- Tamaño: 71.5 MiB
- SHA-256: `e92022ca5f20dca35414eaf85738c3397a06c00728daf5fac36e833abd848867`
- Firma Authenticode: omitida (`CSC_IDENTITY_AUTO_DISCOVERY=false`)
- El runtime staged incluye `src/runtime/daily-capabilities.mjs`, `src/rag/` y `src/jobs/`

CI: Linux ejecuta la suite y el empaquetado portable; Windows ejecuta la misma suite Node. El job de electron-builder en Linux sigue con `continue-on-error` heredado (descarga de Electron/Wine); el portable de esta VM sí se generó.

## 6. Arranque candidato en Acer

```powershell
git fetch origin cursor/kort-consolidacion-candidata-v1-e235
git checkout cursor/kort-consolidacion-candidata-v1-e235
ollama pull qwen3:8b
ollama pull qwen3.5:4b
$env:KORT_DESKTOP_MODEL = "qwen3:8b"
node scripts/start-kort-desktop-windows.mjs
```

Ollama solo en `127.0.0.1:11434`. WealthOs, si se prueba factura, solo en `127.0.0.1:4319`. Documentos RAG: `%USERPROFILE%\.kort-local\rag-docs` (o `KORT_HOME\rag-docs`). No activar `KORT_GOOGLE_MODE=live` en esta auditoría salvo OAuth de laboratorio ya preparado por el propietario; el default es fixture.

Comandos de lectura diaria (sintéticos hasta OAuth):

- `lee mi correo`
- `lee mi agenda`
- `indexa documentos locales`
- `busca en documentos <consulta>`
- `trabajos persistentes`

## 7. Riesgos residuales

1. **Co-residencia 8B+4B en 8 GB**: `keep_alive` 5m permite ambos en Ollama; la VRAM real del Acer no se midió aquí.
2. **Fallback silencioso**: si `qwen3:8b` no está instalado, el runtime usa `qwen3.5:4b`. Hay que confirmar en Acer qué modelo respondió.
3. **Google live**: el modo live exige almacén; sin él se queda en fixtures. Un live mal configurado no debe degradar a envío.
4. **RAG y PDF**: la allowlist impide salir de `rag-docs` / `KORT_RAG_ROOTS`; un PDF hostil sigue siendo dato no fiable.
5. **Jobs `waiting_human`**: las mutaciones siguen fail-closed; reanudar exige `humanAuthAt`.
6. **Portable sin firma**: SmartScreen en Acer puede avisar; no hay certificado en esta VM.
7. **PR #42 no fusionado**: el laboratorio longitudinal sigue fuera de esta rama a propósito, para no crear un segundo producto.
8. **`main` divergente**: esta candidata no se rebasa sobre `main`; el PR es revisable contra la base #41. Fusionar a `main` queda fuera de este mandato.

## 8. Cierres quirúrgicos de la auditoría Antigravity (19/12/2026)

Hallazgos aplicados sobre `b220ce6f` en esta misma rama candidata. Sin auto-merge.

| # | Cierre | Estado |
|---|--------|--------|
| 1 | `companion-controller.mjs` vuelve a llamar `beginExecution()` tras `beginThinking()`; las notificaciones no interrumpen `ejecucion` | Aplicado |
| 2 | `build-windows.mjs` ejecuta `sync-kort-identity-renderer.mjs` antes de stage/empaquetado | Aplicado |
| 3 | `renderer/kort-motion.mjs` mapea `ejecucion` → hoja `pensamiento` (`kort-asset://motion/pensamiento.png`); se elimina el fallback a `PLACEHOLDER`; el shell Windows pinta solo PNG originales de movimiento; `kort-avatar` permanece como contrato de estado, oculto cuando el PNG original está activo | Aplicado |
| 4 | `electron-builder.yml` usa `assets/kort-original/Kort.ico`; `main-app.mjs` usa `Kort.ico` / `Kort-icon.png` en ventana y bandeja | Aplicado |
| 5 | WealthOs se redescubre en cada health/preview/registro: `%TEMP%/wealthos-kortia-bridge.json` y, si no hay URL, `127.0.0.1:4319`. `wealthOsUrl: ""` sigue fail-closed | Aplicado |
| 6 | `.github/workflows/synthetic.yml` conserva la suite Linux/Windows del producto e incorpora el job `Kort Lab v1 · Windows` de PR #42 (`8d0c6d5a`). El job arranca siempre; las pruebas del laboratorio corren solo si existen `lab/evaluacion-v1/*` | Aplicado |
| 7 | Capacidades ya existentes quedan expuestas y documentadas; Gmail/Calendar siguen en fixtures hasta OAuth del propietario | Aplicado |

Los 13 PNG de `apps/desktop-windows/assets/preview-captures/` se retiraron: ningún test de la suite los leía (`tests/capture-preview-states.mjs` solo los escribe si hay Playwright).

## 9. Exposición limpia de capacidades ya cableadas

Defaults seguros. Esta sección no activa datos reales.

### Enrutador multi-modelo (`KORT_MODEL_ROUTER`)

- Activo por defecto en `scripts/kort.mjs --serve` y en Kort Desktop.
- `KORT_MODEL_ROUTER=0` vuelve al proveedor Ollama de un solo modelo.
- `think: false` en cada `/api/chat`.
- Primario `qwen3:8b`; co-residente de respaldo `qwen3.5:4b` si el primario no está instalado.
- `keep_alive` por defecto `5m`; se rechaza `-1`.
- Ollama solo en `127.0.0.1:11434`.

### Trabajos persistentes (`kort_jobs`)

- Motor: `src/jobs/kort-jobs.mjs`.
- Comando de conversación: `trabajos persistentes`.
- Panel loopback de solo lectura: `GET /trabajos` en `127.0.0.1:8794` con la credencial local.
- Las mutaciones siguen fail-closed; reanudar un job `waiting_human` exige `humanAuthAt`.

### Carpetas RAG (`src/rag/`)

- Raíz por defecto: `<KORT_HOME>/rag-docs` (perfil privado: `%USERPROFILE%\.kort-local\rag-docs`).
- Raíces extra: `KORT_RAG_ROOTS` (allowlist; path traversal rechazado).
- Comandos: `indexa documentos locales` y `busca en documentos <consulta>`.
- Loopback: `POST /documentos/buscar`.
- Las citas entran al chat como datos no fiables (`untrusted_data`).

### Gmail / Calendar

- Default: fixtures sintéticos (`lee mi correo`, `lee mi agenda`, `GET /correo`, `GET /agenda`).
- Live solo con `KORT_GOOGLE_MODE=live` **y** almacén de credenciales.
- El propietario activa OAuth real únicamente con `node scripts/setup-personal-oauth.mjs --apply`. Hasta entonces no hay buzón ni calendario reales.

## 10. Fuera de alcance (cumplido)

- Sin arquitecturas paralelas ni segundo renderer.
- Sin fusión automática.
- Sin datos personales reales ni credenciales reales.
- Sin gasto de APIs de pago; Ollama y WealthOs permanecen en loopback.
- Controles fail-closed, sandbox Electron y allowlist de solo lectura se mantienen.
