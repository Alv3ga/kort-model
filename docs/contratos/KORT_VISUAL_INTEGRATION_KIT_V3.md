# Kit de integración visual Kort V3

Estado: candidato revisable. `visualIdentityStatus: PENDING_HUMAN_APPROVAL`.
Este kit desacopla el contrato SSE/runtime de los activos, escalas y superficies.
ChatGPT puede sustituir personaje, casita, expresiones, escalas y superficies **sin tocar el runtime**.

No aprueba identidad visual definitiva. No modifica los PNG/ICO originales.

## Inventario de activos

Raíz: `apps/desktop-windows/assets/kort-original/`.

| Recurso | Formato | Dimensión fuente | Uso |
|---|---|---|---|
| `Kort.ico` / `Kort-icon.png` | ICO / PNG | icono de app | ventana y bandeja |
| `environment/casita.png` | PNG RGBA | 72×48 | entorno de reposo/regreso |
| `sprites/*.png` | PNG RGBA | 96×110 (sheets × N) | fallback de sprite |
| `motion/*.png` | PNG RGBA | 96×110 × frames | compositor canvas |
| `MANIFEST.json` | JSON | — | inventario de sprites |
| `motion/MOTION.json` | JSON | frame 96×110 | frames, intervalos, loop |

Hashes: ver `docs/verificacion/kort-v3-asset-hash-provenance.md`.

## Anclajes y zonas seguras

- Ventana transparente: 360×320.
- Personaje: slot CSS 108×124, fuente 96×110, `object-fit: contain`, sin recorte ni deformación.
- Escala permitida: 0.85–1.20 respecto al slot CSS. El PNG original no se reescala en disco.
- Zona segura: 8 px interiores.
- Etiqueta de estado: junto al personaje (`#state-label`), no flotando en la esquina superior.
- Casita: esquina inferior derecha del stage, 72×48.

## 10 estados canónicos

`reposo`, `atencion`, `salida_casa`, `escucha`, `pensamiento`, `conversacion`, `revelacion`, `ejecucion`, `regreso`, `silencio`.

Prioridad inmutable: `STOP > permiso > escucha > ejecucion > conversacion > reposo`.

Correspondencia de hojas:

| Estado | Motion |
|---|---|
| reposo / silencio | `motion/reposo.png` |
| atencion | `motion/curiosidad.png` |
| salida_casa | `motion/aparicion.png` |
| escucha | `motion/escucha.png` |
| pensamiento / ejecucion | `motion/pensamiento.png` |
| conversacion | `motion/respuesta.png` |
| revelacion | `motion/recepcion_documento.png` |
| regreso | `motion/regreso.png` |

## Superficies

1. **Presencia silenciosa**: solo Kort + casita + etiqueta próxima. Click-through en el área transparente.
2. **Conversación rápida**: al clic, bandeja o `Ctrl+Shift+K`. Controles: escribir, PTT, silenciar, adjuntar, STOP, Ampliar, cerrar.
3. **Espacio ampliado**: `renderer/expanded.html`, mismo proceso y runtime. Pestañas: conversación, memoria local, documentos, Kortia, Founder solo lectura, **Conectores**, **Acontecimientos**, configuración.

Paleta candidata: marfil `#f7f5eb`, verde alpino `#244b40`. Sigue pendiente de aprobación humana.

Módulo de tema: `apps/desktop-windows/lib/visual-theme.mjs`.

## Contrato SSE con heartbeat

`GET http://127.0.0.1:<puerto>/eventos-estado`

- Snapshot inicial + transiciones reales `event: estado`.
- Cada evento incluye `seq` monótono y `emittedAt` (ISO) para medir transporte.
- Cada 15 s: comentario `: ping <iso>\n\n`. El heartbeat **nunca** emite `event: estado` ni inventa reposo/silencio.
- El cliente (`kort-state-stream.mjs`) detecta silencio (~35 s), pasa a `disconnected`, congela el último frame, reconecta con backoff exponencial, tope y jitter acotado, y recupera el snapshot canónico.
- Duplicados, eventos fuera de orden y snapshots antiguos se descartan por `seq` / `timestamp`.

## Restricciones Electron

- Loopback literal `127.0.0.1`.
- `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`.
- Navegación y `window.open` denegados.
- Presencia multi-monitor: `primary` (predeterminado, `getPrimaryDisplay()`), `fixed`, `active`, `contextual`.
- Persistencia en `KORT_HOME/presence-settings.json` (sintético aislado).
- Reposición por `display-metrics-changed` / `display-added` / `display-removed` / `powerMonitor.resume` **sin robar el foco**.

## Microinteracciones previstas

- Clic corto en Kort: abre conversación compacta.
- Arrastre: mueve y persiste posición + `displayId`.
- PTT local, barge-in, STOP / doble Escape.
- STOP fuera de cola; respuestas tardías no reaniman.

## Ejemplos de integración

Sustituir tema sin tocar runtime:

```js
import { KORT_VISUAL_THEME_V3, resolveVisualAsset } from "./lib/visual-theme.mjs";
const reposo = resolveVisualAsset(KORT_VISUAL_THEME_V3, "motion/reposo.png");
```

Consumir SSE (loopback + credencial local):

```
event: estado
data: {"state":"escucha","seq":4,"timestamp":"...","emittedAt":"...","realSignal":true,...}

: ping 2026-12-20T09:00:00.000Z
```

Previsualización móvil sintética: `apps/desktop-windows/preview/kort-v3-mobile-preview.html` (`MODO SIMULADO`).

## V5 — Conectores y Kort Events

El runtime loopback autenticado expone, sin credenciales en el frontend:

- `GET /conectores-personales` — fuente, permisos de solo lectura, datos, frecuencia, retención, estado, última sincronización.
- `POST /conectores-personales/revocar` — desconectar / revocar Gmail y Calendar locales.
- `GET /eventos-personales` — acontecimientos activos. En silencio / no molestar: `silent: true`, `notify: false`.
- `POST /eventos-personales/decision` — `remind_tomorrow`, `suppress`, `notify_on_change`, `not_now`, `mark_relevant`, `resolve`.

Fuera del modo sintético no se inventan acontecimientos. Un acontecimiento no dispara planificación autónoma ni notificaciones indiscriminadas.

Los eventos SSE de estado incluyen `origin` y `signalProvenance`. En runtime sintético / mock: `realSignal: false`.

Matriz y rollback: `docs/verificacion/KORT_UNIFIED_V5_CAPABILITY_MATRIX.md`.
