# Candidata Windows instalable (modo sintético)

Candidata Electron de Kort Desktop para uso diario **solo con datos sintéticos**.
`KORT_DATA_MODE=synthetic`. Sin datos personales reales. 0 € extra. Sin firma Authenticode en este flujo.
No fusionar a `main`. No se tocan los activos de `apps/desktop-windows/assets/kort-original/`.

## Requisitos en Windows 11

- Node.js 20 o superior en PATH
- Windows 11 x64
- Ollama opcional en `127.0.0.1:11434` (si falta, el servicio arranca con `--no-model`)
- WealthOs opcional en `127.0.0.1:4319` para el puente Kortia

## Build reproducible

En PowerShell, desde la raíz del repo:

```powershell
cd apps\desktop-windows
npm install
$env:KORT_DATA_MODE = "synthetic"
npm run build:win:synthetic
```

Equivalente:

```powershell
$env:KORT_DATA_MODE = "synthetic"
node apps/desktop-windows/scripts/build-windows-synthetic.mjs
```

El script reutiliza `scripts/build-windows.mjs`:

1. `node apps/desktop-windows/scripts/sync-kort-identity-renderer.mjs`
2. `node apps/desktop-windows/scripts/stage-kort-runtime.mjs`
3. `npm install` en `apps/desktop-windows`
4. `electron-builder --win --x64` (portable + NSIS)

Solo portable (si NSIS/Wine no está disponible):

```powershell
$env:KORT_DATA_MODE = "synthetic"
$env:KORT_SKIP_NSIS = "1"
node apps/desktop-windows/scripts/build-windows-synthetic.mjs
```

Artefactos:

- `dist/desktop-windows/Kort-Desktop-0.1.1-portable-x64.exe`
- `dist/desktop-windows/Kort-Desktop-0.1.1-setup-x64.exe`

## Instalación y arranque sintético en Windows 11

Instalador NSIS (permite elegir carpeta):

```powershell
.\dist\desktop-windows\Kort-Desktop-0.1.1-setup-x64.exe
```

Portable (sin instalar):

```powershell
$env:KORT_DATA_MODE = "synthetic"
$env:KORT_HOME = "$env:TEMP\kort-synthetic-home"
$env:KORT_VOICE_MOCKS = "0"
.\dist\desktop-windows\Kort-Desktop-0.1.1-portable-x64.exe
```

Arranque sin empaquetar, mismo modo sintético:

```powershell
$env:KORT_DATA_MODE = "synthetic"
$env:KORT_HOME = "$env:TEMP\kort-synthetic-home"
node scripts/start-kort-desktop-windows.mjs
```

El supervisor de escritorio, con `KORT_DATA_MODE=synthetic`, lanza:

```text
node scripts/kort.mjs --serve --sintetico --home %TEMP%\kort-synthetic-home --port 8794
```

`--sintetico` rechaza el perfil privado `%USERPROFILE%\.kort-local`.

## Comprobaciones locales

```powershell
curl http://127.0.0.1:8794/salud
node scripts/prueba-fisica-windows-3casos.mjs --mode=fixture
```

Caso 3 contra WealthOs vivo (fail-closed, sin stub):

```powershell
node scripts/prueba-fisica-windows-3casos.mjs --mode=physical --require-live-wealthos --kortia-home=$env:TEMP\kort-fisica-kortia
```

Tras reiniciar Kort y WealthOs:

```powershell
node scripts/prueba-fisica-windows-3casos.mjs --verify-persistence-only --require-live-wealthos --kortia-home=$env:TEMP\kort-fisica-kortia
```

## Límites honestos

- SmartScreen puede avisar: el binario de este flujo no lleva Authenticode.
- El runtime empaquetado sigue necesitando Node 20+ en PATH para el servicio loopback, salvo que Electron lo ejecute con `ELECTRON_RUN_AS_NODE`.
- La identidad visual permanece `PENDING_HUMAN_APPROVAL`.
