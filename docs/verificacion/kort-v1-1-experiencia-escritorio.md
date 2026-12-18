# Kort V1.1 — experiencia real de escritorio (18 dic 2026)

Rama: `cursor/kort-v1-1-desktop-experience-11f0`  
Base: continúa **PR #25** (`cursor/kort-v1-cierre-operativo-22c2`) sin reescribir #21–#25.

## Qué incluye esta entrega

| Área | Implementado en agente / CI | Simulado | Pendiente prueba física Windows 11 (Acer) |
|------|----------------------------|----------|-------------------------------------------|
| Empaquetado Windows (`electron-builder` portable + NSIS) | Pipeline `build-windows.mjs`, stage runtime | Binario win cross-compiled sin firma | Authenticode, arranque doble clic + servicio empaquetado |
| Estados de interacción extendidos | Tests `desktop-companion`, `kort-v1-1-desktop-experience` | Animación aparición en renderer | Latencia/GPU reales |
| Avatar original | `MANIFEST.json` + `avatar-assets.mjs` (fallback PLACEHOLDER) | Sprites CSS provisionales | Copiar sprites originales del Founder a `assets/kort-original/` |
| Bocadillos compactos / detalle / silencio | `bubbles.mjs` + UI renderer | — | Legibilidad DPI 125–150 % |
| Voz local push-to-talk | Contrato voz + STT mock; PTT en UI | Micrófono WebRTC + mock utterance si falla permiso | STT/TTS locales reales (Whisper/Piper) |
| Ciclo vida / huérfanos | `before-quit` limpia timers; lanzador unificado mata hijo serve | Electron no ejecutado en CI | Salir desde bandeja, Task Manager sin `electron.exe` residual |

## Estados de interacción (motor)

| Estado motor | Significado UI |
|--------------|----------------|
| `aparicion` | Sale progresivamente de la casita |
| `reposo` | En casita |
| `escucha` | Atención (texto o PTT) |
| `pensamiento` | Consulta harness |
| `respuesta` | Respuesta lista (transición breve) |
| `conversacion` | Bocadillo activo |
| `curiosidad` | Gesto contextual |
| `recepcion_documento` | Drop de archivo (datos no fiables) |
| `notificacion` | Aviso proactivo |
| `regreso` | **Retirada** hacia casita |

## Empaquetado Windows

### Instalación mínima (desarrollo / sin empaquetar)

```powershell
cd <repo>
cd apps\desktop-windows; npm install; cd ..\..
node scripts/start-kort-desktop-windows.mjs
```

### Ejecutable portable / instalador

```powershell
cd <repo>\apps\desktop-windows
npm install
node scripts/build-windows.mjs
```

Artefactos: `dist/desktop-windows/Kort-Desktop-*-portable-x64.exe` y `Kort-Desktop-*-setup-x64.exe`.

En **CI Linux** (sin firma):

```bash
KORT_SKIP_NSIS=1 KORT_BUILD_WINDOWS=1 node apps/desktop-windows/scripts/prepare-portable.mjs
```

Limitaciones conocidas en VM Linux:

- No hay **Authenticode**; Windows SmartScreen puede advertir.
- El runtime Kort empaquetado en `extraResources/kort-runtime` aún requiere **Node 20+** en PATH para el servicio loopback unificado, salvo que el Founder ejecute el flujo Node embebido en una iteración posterior.
- Herramientas NSIS/Wine pueden fallar; use `KORT_SKIP_NSIS=1` para solo portable.

## Avatar original (sin rediseño)

Coloque los archivos listados en:

`apps/desktop-windows/assets/kort-original/`

según `MANIFEST.json` (sprites 96×110 PNG RGBA, casita 72×48). El adaptador informa `avatarAssetTrace` en la vista (`original_missing` → CSS PLACEHOLDER).

## Protocolo aceptación Windows 11 (Acer)

1. Clonar rama `cursor/kort-v1-1-desktop-experience-11f0` (sobre base #25).
2. Ejecutar portable o arranque unificado.
3. **DPI**: 100 %, 125 %, 150 % — comprobar que bocadillo/avatar no se recortan (ventana 360×320 + `layoutOffset`).
4. **Multi-monitor**: arrastrar Kort a monitor secundario; doble clic → retirada a casita del monitor ancla.
5. **PTT**: mantener 🎤, frase «modo concentración»; no debe quedar icono de mic activo tras soltar.
6. **Silencio**: 🔕 suprime avisos 1 h.
7. **Documento**: arrastrar PDF → estado `recepcion_documento` sin enviar contenido al repo.
8. **Cierre**: Salir en bandeja; verificar que no queden `electron.exe` ni `node` hijos de Kort.

Registrar evidencia en `runs/` (gitignored) o capturas locales.

## Comandos de prueba (repo)

```bash
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
node apps/desktop-windows/scripts/prepare-portable.mjs
```

## PR y dependencias

- Depende de **PR #25** (cierre operativo V1).
- Sin merge, OAuth real, ni despliegue cloud.