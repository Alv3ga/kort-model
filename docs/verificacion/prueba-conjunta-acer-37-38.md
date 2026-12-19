# Prueba conjunta Acer Windows 11 — integración PR #37 + PR #38

**Rama integrada:** `cursor/kort-integrada-ejecutable-37-38`  
**Base del PR:** `feat/kort-mission-01-operational-contract` (PR #35, commit `02dc5c88`)  
**Origen funcional:** PR #37 (`cursor/kort-desktop-consolidacion-34-36-d50d`, `d21ce01`) + PR #38 (`cursor/kort-director-founder-kortia-v1-4aaa`, `5ffadb4`)

Este documento no sustituye a las verificaciones de PR #34, #35, #36, #37 ni #38; describe cómo probar **la rama integrada** en el Acer.

## Dependencias entre PR y sistemas externos

| Pieza | PR / rama | Rol en la integrada |
|-------|-----------|---------------------|
| Contrato misión + FOL | **#35** `feat/kort-mission-01-operational-contract` | Base de gobernanza (`src/mission/`, loopback misiones, FOL) |
| Identidad desktop selectiva | **#34** (absorbido en **#37**) | `MANIFEST.json`, placeholders, `visualIdentityStatus: PENDING_HUMAN_APPROVAL` |
| Motion v1 companion | **#36** (absorbido en **#37**) | Transiciones renderer / companion |
| Consolidación desktop #34+#36 | **#37** `cursor/kort-desktop-consolidacion-34-36-d50d` | Shell Electron endurecido (`sandbox: true`, `assertTrustedIpcSender`, `kort-asset://`, sin `../../../src/` en runtime empaquetado) |
| Director Kort → Founder + finanzas Kortia | **#38** `cursor/kort-director-founder-kortia-v1-4aaa` | `director-bridge`, `kortia-finance-bridge`, `GET /director/estado`, `POST /kortia/factura` |
| **Integrada ejecutable (este PR)** | `cursor/kort-integrada-ejecutable-37-38` | #37 + #38 en una sola rama lista para Acer |
| Reconciliación fiscal WealthOs | PR **#129** / **#130** (repos WealthOs, no mergeados aquí) | Kort delega en `KORT_WEALTHOS_URL` (loopback); ver también `acer-guia-rapida-v2.md` |
| Guía rápida Acer V2 (PNG + WealthOs) | Rama hija `cursor/kort-integrada-v2-assets-wealthos-dae0` | `docs/verificacion/acer-guia-rapida-v2.md` |

## Checkout y arranque en Acer (Windows 11)

```powershell
cd C:\ruta\al\clon\kort-model
git fetch origin
git checkout cursor/kort-integrada-ejecutable-37-38
git log -1 --oneline

cd apps\desktop-windows
npm install
cd ..\..

node scripts/start-kort-desktop-windows.mjs
```

El lanzador arranca el servicio loopback (`node scripts/kort.mjs --serve`) en **127.0.0.1** y luego Electron. El perfil por defecto es `%USERPROFILE%\.kort-local` (override con `--home` o `KORT_HOME`).

### Perfil sintético de laboratorio (sin tocar perfil privado)

```powershell
mkdir C:\Temp\kort-integrada-home
node scripts/kort.mjs --serve --sintetico --home C:\Temp\kort-integrada-home --port 8794
```

En otra consola, con Desktop apuntando al mismo `KORT_HOME`:

```powershell
$env:KORT_HOME="C:\Temp\kort-integrada-home"
node scripts/start-kort-desktop-windows.mjs
```

## Recorrido manual recomendado

### A. Director (Founder) con compuerta humana

1. En la ventana Kort, enviar (texto o burbuja):  
   `Kort, revisa cómo va Kortia, comprueba qué ha hecho Builder, identifica qué falta y encarga a Founder que continúe.`
2. Comprobar que la UI muestra misión **pendiente de autorización** (`#mission-approve` visible, sin ejecución FOL antes del clic).
3. Pulsar **Autorizar misión** (`#mission-approve`) y esperar estado **COMPLETADA** en la burbuja / panel de misión.
4. Cerrar Kort Desktop y el proceso `kort.mjs --serve` (bandeja / cierre limpio).
5. Volver a arrancar con el **mismo** `--home` / `KORT_HOME`.
6. Verificar persistencia (PowerShell + credencial local del perfil, no imprimir el valor en logs públicos):

```powershell
# Sustituir PUERTO y leer credencial desde el almacén del perfil (herramienta interna del repo).
Invoke-RestMethod -Uri "http://127.0.0.1:PUERTO/director/estado" -Headers @{ Authorization = "Bearer CREDENCIAL" }
```

Debe aparecer historial en `%KORT_HOME%\director\director-history.json` y snapshot de misiones coherente.

### B. Factura sintética Kortia (determinista)

```powershell
$body = @{
  factura = @{
    baseImposableCents = 100000
    vatRateBps = 2100
    irpfRetentionBps = 0
    category = "software"
    date = "2026-12-18"
    documentSourceId = "acer-demo-factura-001"
    documentOrigin = "manual_acer"
  }
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Method POST -Uri "http://127.0.0.1:PUERTO/kortia/factura" `
  -Headers @{ Authorization = "Bearer CREDENCIAL"; "Content-Type" = "application/json" } `
  -Body $body
```

Reiniciar Kort y comprobar `%KORT_HOME%\kortia-finance\kortia-finance-ledger.json` con el mismo `receiptSha256`.

### C. Reinicio completo

Repetir A y B, reiniciar servicio + Desktop, y confirmar que encargo delegado, recibos SHA-256, lecciones del director y factura incorporada **no se pierden**.

## Desglose estricto de verificación

| Nivel | Qué cubre | Estado en esta entrega |
|-------|-----------|-------------------------|
| **(1) CI / VM** | `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs`; `tests/kort-integrada-ejecutable.test.mjs` (git real, fail-closed, persistencia tras segunda instancia loopback, coexistencia `#mission-approve` + director + Kortia) | Verificado en agente |
| **(2) Simulado / assets** | Sprites PNG originales Founder, ZIP referencia ChatGPT `v28.15`, firma Authenticode portable, FOL/Agentes/Codex reales en hardware | Pendiente humano / assets |
| **(3) Acer Windows 11 físico** | Click-through DPI, GPU, voz PTT real, Task Manager sin huérfanos, Ollama 127.0.0.1 | Pendiente prueba en Acer |

## Invariantes de seguridad desktop (heredados de #37)

- `sandbox: true` y `assertTrustedIpcSender` en `apps/desktop-windows/electron/main-app.mjs`
- Protocolo `kort-asset://` para assets; imports runtime sin `../../../src/` en `electron/` ni `lib/`
- 17 IDs DOM en `apps/desktop-windows/renderer/index.html` (incl. `#mission-approve`, `#mission-cancel`)
- Loopback estricto `127.0.0.1` en servidor y cliente

## Tests automatizados (referencia CI)

```bash
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
```

Incluye `tests/kort-director-founder-kortia.test.mjs` (PR #38) y `tests/kort-integrada-ejecutable.test.mjs` (este PR).