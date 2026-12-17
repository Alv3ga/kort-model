# Kort Desktop · compañero flotante en Windows

Fecha: 2026-12-17  
Estado de identidad visual: **`PENDING_HUMAN_APPROVAL`** (sin assets finales ni rediseño del personaje en este repositorio público).

## Objetivo

Ofrecer un compañero de escritorio en Windows que flote sobre el escritorio, se mueva de forma independiente, vuelva a una **casita fija** configurable y muestre **bocadillos** y **avisos proactivos** gobernados, conectados al harness local de Kort (`scripts/kort.mjs`, `src/kort-context.mjs`, servidor loopback `127.0.0.1:8794`) sin copiar datos privados al repositorio.

## Separación de capas

```mermaid
flowchart TB
  subgraph shell [Shell nativo Windows]
    WV[WebView2 / ventana Win32]
    INP[Entrada puntero / hit-test regional]
    DWM[Compositor DWM transparencia]
  end
  subgraph motor [Motor agnóstico en repo]
    FSM[src/desktop-companion]
    POS[posición y ancla casita]
    BUB[política de bocadillos]
    NOT[cola de avisos proactivos]
  end
  subgraph nucleo [Núcleo Kort existente]
    HAR[harness / kort-context]
    MEM[memoria y recibos]
    SRV[servidor conversación loopback]
  end
  WV -->|eventos UI normalizados| FSM
  FSM --> POS
  FSM --> BUB
  FSM --> NOT
  FSM <-->|eventos y turnos| HAR
  HAR --> MEM
  HAR --> SRV
```

| Capa | Responsabilidad | No hace |
| --- | --- | --- |
| **Motor** (`src/desktop-companion/`) | Estados, transiciones, posición, bocadillos, cola de avisos, contrato `visualIdentityStatus` | Renderizar personaje final, Win32, red |
| **Shell Windows** (fuera de este PR) | Ventana `frameless`, `always-on-top`, click-through, WebView, theming neutro | Decidir recibos, mutar memoria, inferir identidad visual |
| **Núcleo Kort** | Memoria, recibos, abstención Founder, proveedor de modelo sustituible | Posicionar ventanas ni spam de toasts |

## Ventana Windows (diseño técnico)

### Superficie

- Ventana **sin marco** (`WS_POPUP`), fondo **transparente** vía capa acrílica o `DWMWA_USE_IMMERSIVE_DARK_MODE` + región alfa en WebView2.
- **`always-on-top` opcional** por preferencia de usuario (no forzado en primer arranque).
- **Click-through selectivo**: regiones transparentes delegan el hit-test al escritorio; la silueta interactiva del compañero y los bocadillos reciben entrada. Implementación prevista: mapa de máscara vectorial o hit-test por rectángulos actualizado desde el motor (`position` + slots de bounding box), sin fijar la forma final del personaje.

### Multi-monitor y área de trabajo

- Coordenadas en espacio virtual de escritorio (como `GetMonitorInfo` + `rcWork`).
- El motor expone `setMonitors` / `homeAnchor.monitorIndex` y recorta con `clampPositionToWorkArea` (véase `position.mjs`).
- Arrastrar el compañero no cambia el monitor de ancla salvo configuración explícita del usuario.

### Casita fija (`homeAnchor`)

- Ancla por esquina o borde (`top-left`, `bottom-right`, `center-bottom`, …) y margen en píxeles.
- Estado `reposo`: posición = ancla.
- Estado `regreso`: interpolación suave hacia ancla (`stepReturnHome`); con `prefers-reduced-motion` → teletransporte instantáneo.
- Tras conversación o snooze de aviso, transición ordenada `regreso` → `reposo`.

## Máquina de estados (contrato verificable)

Estados obligatorios implementados en `src/desktop-companion/companion.mjs`:

| Estado | Significado |
| --- | --- |
| `reposo` | Idle en casita fija |
| `escucha` | Atención al usuario (micrófono / foco / clic) |
| `pensamiento` | Consulta al harness local (sin interrumpir con avisos de prioridad baja) |
| `conversacion` | Bocadillo de diálogo activo |
| `notificacion` | Aviso proactivo gobernado |
| `regreso` | Vuelta ordenada a la casita |

Transiciones válidas: tabla en `src/desktop-companion/transitions.mjs` (`VALID_TRANSITIONS`). Cualquier otro salto es **inválido** salvo pruebas internas con `force`.

## Bocadillos

- Política en `bubbles.mjs`: un bocadillo visible principal (`maxVisible: 1`), tipos `dialogo` | `pensamiento` | `aviso`.
- Duración acotada; con **`prefers-reduced-motion`** se acortan tiempos y las pistas de animación son `instant` / `none`.
- Contenido textual proviene del harness o de metadatos de eventos; no se incrustan rutas locales ni PII en el repositorio.

## Avisos proactivos (anti-spam)

- Cola con prioridad `baja` | `normal` | `alta` | `critica` (`notifications.mjs`).
- **Intervalo mínimo** entre avisos visibles (salvo `critica`).
- **Silencio** y **snooze** deshabilitan display hasta timestamp; desde `notificacion` llevan a `reposo` o `regreso`.
- Mapeo inicial de eventos del harness: `receipt_confirmada`, `receipt_fallida`, `founder_stale`, `harness_turn_failed` → notificación (extensible sin cambiar estados).
- Durante `pensamiento`, los avisos se encolan pero **no** cambian a `notificacion` (evita interrumpir consultas al núcleo).

## Identidad visual

- Campo obligatorio: `visualIdentityStatus: "PENDING_HUMAN_APPROVAL"`.
- `assertVisualAssetAllowed()` impide cargar sprites, paletas o voces finales hasta aprobación humana fuera del flujo automático.
- El shell solo puede usar **tokens neutros** (slots de geometría, anclas, z-order) documentados aquí; el diseño del personaje queda fuera de alcance de este bloque.

## Integración con el harness local

1. El proceso del shell mantiene un cliente HTTP a `127.0.0.1:8794` con la credencial generada por `--serve` (nunca commiteada).
2. Turnos de usuario: `escucha` → `pensamiento` → POST `/conversar` → `conversacion` con bocadillo.
3. Eventos derivados de recibos / evaluaciones / observador Founder (solo metadatos) se publican al motor vía `ingestHarnessEvent`.
4. El motor **no** escribe memoria; solo refleja estado de UI y cola de avisos.

## Pruebas

- `tests/desktop-companion.test.mjs`: transiciones, posición, regreso, bocadillos, cola, `PENDING_HUMAN_APPROVAL`.
- CI `synthetic`: `node --test tests/*.test.mjs` y scripts existentes del repositorio.

## Fuera de alcance (este PR)

- Binario Win32 / empaquetado MSIX.
- Assets gráficos o voz del personaje.
- Integración Founder bidireccional (rama paralela `grok/kort-pr11-harness-consolidacion` / PR #12).
- Sincronización móvil o telemetría en la nube.

## Referencias en repo

- Contrato aplicación local: `data/contracts/aplicacion-local-v0.json`
- Harness modelo: `data/contracts/harness-modelo-v0.json`
- API conversación loopback: `src/local-server.mjs`
- Módulo compañero: `src/desktop-companion/index.mjs`