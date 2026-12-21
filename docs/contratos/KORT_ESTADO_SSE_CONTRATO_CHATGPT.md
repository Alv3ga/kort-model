# Contrato exacto de estado y SSE para ChatGPT

Este documento describe el contrato loopback de Kort para `GET /estado-kort` y `GET /eventos-estado`.
Solo aplica en `127.0.0.1`. Exige `Authorization: Bearer <credencial local de 64 hex>`.
No fusionar a `main`. Datos sintéticos. Activos originales intactos.

Los 10 estados coinciden con DESIGN_SYSTEM v0.1:

`reposo`, `atencion`, `salida_casa`, `escucha`, `pensamiento`, `conversacion`, `revelacion`, `ejecucion`, `regreso`, `silencio`.

Prioridad inmutable:

`STOP > permiso > escucha > ejecucion > conversacion > reposo`

Toda transición declara `origin` y `signalProvenance` (`real`, `simulado`, `reproducido`, `no_disponible`, `bloqueado`, `pendiente_autorizacion`). `realSignal: true` solo cuando la procedencia es real. Mocks, fixtures y modo sintético emiten `realSignal: false`. Quedan prohibidos los temporizadores ficticios.

## Arranque reproducible

```bash
export KORT_DATA_MODE=synthetic
export KORT_HOME=/tmp/kort-synthetic-home
node scripts/kort.mjs --serve --sintetico --home "$KORT_HOME" --port 8794 --no-model
```

La credencial queda en `$KORT_HOME/credencial.txt` y no se imprime.

```bash
CRED=$(tr -d '\n' < /tmp/kort-synthetic-home/credencial.txt)
```

## GET /estado-kort

### Esquema exacto

```json
{
  "state": "reposo",
  "sourceEvent": "boot",
  "timestamp": "2026-12-19T12:00:00.000Z",
  "realSignal": true,
  "priority": "reposo",
  "reason": "arranque_local",
  "canInterrupt": true,
  "reducedMotion": false,
  "noMolestar": false,
  "motion": {
    "reducedMotion": false,
    "noMolestar": false,
    "animate": true,
    "interruptAllowed": true
  },
  "canonicalStates": [
    "reposo",
    "atencion",
    "salida_casa",
    "escucha",
    "pensamiento",
    "conversacion",
    "revelacion",
    "ejecucion",
    "regreso",
    "silencio"
  ],
  "priorityOrder": ["STOP", "permiso", "escucha", "ejecucion", "conversacion", "reposo"],
  "pendingPermission": null,
  "lastError": null,
  "micActive": false,
  "voiceState": "idle",
  "overlayActive": false
}
```

Tras la primera transición también aparece `previous`.

Campos de la regla de hierro: `sourceEvent`, `timestamp`, `realSignal`, `priority`, `reason`, `canInterrupt`.

### Ejemplo curl + JSON

```bash
curl -sS \
  -H "Host: 127.0.0.1:8794" \
  -H "Authorization: Bearer $CRED" \
  http://127.0.0.1:8794/estado-kort
```

Sin credencial: `401`. Host distinto de `127.0.0.1:<puerto>`: `403`.

## GET /eventos-estado (SSE)

Cabeceras:

- `content-type: text/event-stream; charset=utf-8`
- `cache-control: no-store`
- `connection: keep-alive`

El primer evento es el snapshot actual. Los siguientes son transiciones reales.
Cada evento incluye `seq` monótono y `emittedAt`.
Cada 15 s el servidor emite el comentario SSE `: ping <iso>`. El heartbeat no es un estado y no dispara animación.

### Esquema de cada evento SSE

```
event: estado
data: {"state":"escucha","previous":"reposo","sourceEvent":"mic_open","timestamp":"2026-12-19T12:00:01.000Z","realSignal":true,"priority":"escucha","reason":"ptt_local","canInterrupt":true,"reducedMotion":false,"noMolestar":false,"motion":{"reducedMotion":false,"noMolestar":false,"animate":true,"interruptAllowed":true}}
```

### Ejemplo curl de stream

```bash
curl -N -sS \
  -H "Host: 127.0.0.1:8794" \
  -H "Authorization: Bearer $CRED" \
  http://127.0.0.1:8794/eventos-estado
```

## POST /accion-kort

Dispara acciones reales del runtime (voz local, guía UIA, permiso, barge-in, STOP, error, recuperación, silencio).

```bash
curl -sS -X POST \
  -H "Host: 127.0.0.1:8794" \
  -H "Authorization: Bearer $CRED" \
  -H "Content-Type: application/json" \
  -d '{"accion":"voz_ptt"}' \
  http://127.0.0.1:8794/accion-kort
```

Acciones admitidas:

| Acción | Efecto real | Estado resultante |
|---|---|---|
| `salida_casa` | salida de casita | `salida_casa` |
| `permiso_pendiente` | permiso humano pendiente | `atencion` |
| `permiso_concedido` | autorización explícita | `ejecucion` |
| `voz_ptt` | abre micrófono local PTT | `escucha` |
| `voz_pensar` | cierra micro y transcribe en local | `pensamiento` |
| `voz_hablar` | TTS local | `conversacion` |
| `conversar` | turno conversacional | `conversacion` |
| `uia_guia` | lectura UIA + overlay `#DCC28D` | `ejecucion` |
| `revelacion` | resultado visible | `revelacion` |
| `barge_in` | corta TTS y vuelve a escucha | `escucha` |
| `stop` | STOP / doble Escape | `silencio` |
| `error` | fallo recuperable | `pensamiento` |
| `recuperacion` | vuelve a reposo | `reposo` |
| `regreso` | retirada a casita | `regreso` |
| `silencio` | silencio explícito | `silencio` |

`POST /conversar` recorre `pensamiento` → `conversacion` → `revelacion` si el turno termina bien.

## Matriz de transiciones permitidas

STOP lleva a `silencio` desde cualquier estado. `force: true` cubre recuperación.

| Desde \ Hacia | reposo | atencion | salida_casa | escucha | pensamiento | conversacion | revelacion | ejecucion | regreso | silencio |
|---|---|---|---|---|---|---|---|---|---|---|
| reposo | sí | sí | sí | sí | sí | sí | sí | sí | sí | sí |
| atencion | sí | sí | no | sí | sí | sí | sí | sí | no | sí |
| salida_casa | sí | sí | sí | sí | sí | sí | no | no | no | sí |
| escucha | sí | no | no | sí | sí | sí | no | sí | no | sí |
| pensamiento | sí | no | no | sí | sí | sí | sí | sí | no | sí |
| conversacion | sí | no | no | sí | sí | sí | sí | sí | sí | sí |
| revelacion | sí | no | no | sí | sí | sí | sí | sí | sí | sí |
| ejecucion | sí | no | no | no | sí | sí | sí | sí | no | sí |
| regreso | sí | no | no | no | no | no | no | no | sí | sí |
| silencio | sí | no | no | sí | no | no | no | no | no | sí |

Prioridad al interrumpir:

1. `STOP` (`silencio`) gana siempre.
2. `permiso` (`atencion`) gana a escucha, ejecución, conversación y reposo.
3. `escucha` gana a ejecución, conversación y reposo.
4. `ejecucion` (`ejecucion`, `pensamiento`) gana a conversación y reposo.
5. `conversacion` (`conversacion`, `revelacion`) gana a reposo.
6. `reposo` (`reposo`, `salida_casa`, `regreso`) es la base.

## Correspondencia con activos originales

Verificados en disco bajo `apps/desktop-windows/assets/kort-original/`. Esta entrega no modifica ni borra esos archivos.
No hay `sprites/ejecucion.png` en el manifiesto original; `ejecucion` reutiliza el sheet de pensamiento ya presente.
`visualIdentityStatus` sigue `PENDING_HUMAN_APPROVAL`. Esta entrega no introduce UI visual definitiva.

| Estado | Sprites | Motion | Entorno |
|---|---|---|---|
| `reposo` | `sprites/reposo.png` | `motion/reposo.png` | `environment/casita.png` |
| `atencion` | `sprites/curiosidad.png` | `motion/curiosidad.png` | `environment/casita.png` |
| `salida_casa` | `sprites/aparicion-sheet.png` | `motion/aparicion.png` | `environment/casita.png` |
| `escucha` | `sprites/escucha.png` | `motion/escucha.png` | — |
| `pensamiento` | `sprites/pensamiento.png` | `motion/pensamiento.png` | — |
| `conversacion` | `sprites/respuesta.png` | `motion/respuesta.png` | — |
| `revelacion` | `sprites/recepcion_documento.png`, `sprites/respuesta.png` | `motion/recepcion_documento.png`, `motion/respuesta.png` | — |
| `ejecucion` | `sprites/pensamiento.png` | `motion/pensamiento.png` | — |
| `regreso` | `sprites/retirada-sheet.png` | `motion/regreso.png` | `environment/casita.png` |
| `silencio` | `sprites/reposo.png` | `motion/reposo.png` | `environment/casita.png` |

También presentes: `Kort.ico`, `Kort-icon.png`, `MANIFEST.json`, `motion/MOTION.json`.

## Prueba de integración

```bash
node --test tests/state-event-sse-live.test.mjs tests/kort-state-event-contract.test.mjs
```
