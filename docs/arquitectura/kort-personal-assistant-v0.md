# Kort Personal Assistant v0 (Bloque 6)

Repositorio público: **solo fixtures sintéticas**. Sin credenciales, sin rutas locales de usuario ni datos reales.

## Alcance

Módulo aislado en `src/personal-assistant/` que **reutiliza** el núcleo existente de Kort (`createKortContext`, `openMemory`, `openSession`, `harness.mjs`, `receipts.mjs`, `seal.mjs`) sin crear un segundo asistente ni un panel independiente.

## Pilares

### 1. Adaptador Gmail (`adapters/gmail/`)

| Pieza | Descripción |
|-------|-------------|
| `oauth-config.mjs` | Scopes mínimos `gmail.readonly` + `gmail.compose`; `client_id` vía `KORT_GMAIL_CLIENT_ID` local; `autoSend: false` |
| `classify.mjs` | Clasificación determinista personal/profesional, prioridad, categoría, importantes y respuestas pendientes |
| `drafts.mjs` | Borradores **locales**; `blockRealSend()` bloquea envío |
| `gmail-adapter.mjs` | Lectura desde `data/personal-assistant/gmail-fixtures.json` |

Acciones propuestas (`reply`, `snooze`, `remind`, `create_task`, `reserve_calendar_block`): `requiresHumanAuth: true`.

### 2. Adaptador Calendar (`adapters/calendar/`)

- Agenda y disponibilidad desde fixtures.
- `detectConflicts()` para solapamientos.
- `proposeEvent` / `proposeWorkBlock` generan recibo `calendar.insert` en estado `proposed` (sin mutación real).
- `correlateWithEmail()` enlaza `emailThreadId` y `projectTag`.

### 3. Proactividad (`proactivity/`)

- `engine.mjs`: señales deterministas (0 tokens).
- `preference-store.mjs`: correcciones del usuario → pesos/supresiones auditables.
- `dedup.mjs`: cooldown anti-duplicados.
- Modos: `focus`, `rest`, `available`.
- `buildDailySummary()` con pendientes recuperados.

### 4. Arquitectura extensible

- `PersonalSourceAdapter` en `adapters/base.mjs` (Gmail, Calendar; preparado Drive/Garmin).
- `createSyncContractSkeleton()`: contrato Acer ↔ Pixel cifrado, sin payload en nube pública.
- `ollama-optional.mjs`: enriquecimiento opcional con fallback determinista.
- `partitionByContext()` separa personal/profesional.

### 5. Seguridad (`security/`)

| Mecanismo | Comportamiento |
|-----------|----------------|
| `untrusted-data.mjs` | Correos/documentos marcados; no ejecutan instrucciones |
| `action-receipt.mjs` | Recibos SHA-256; `gmail.send` / `calendar.*` mutaciones bloqueadas por defecto |
| `credential-store.mjs` | Interfaz OS keychain + almacén en memoria cifrado (tests) |
| `sensitive-memory.mjs` | AES-256-GCM con clave derivada |

Política **fail-closed**: autorización humana explícita antes de cualquier efecto externo.

#### Conectar OAuth real (cuando el humano autorice)

1. Crear proyecto en Google Cloud Console (uso privado del usuario).
2. Habilitar Gmail API y Calendar API.
3. Definir `KORT_GMAIL_CLIENT_ID` en el entorno local (no commitear).
4. Registrar redirect `http://127.0.0.1:8787/oauth/google/callback` en el cliente OAuth.
5. Tras el flujo, guardar tokens en Credential Manager / keychain vía `credential-store` del cliente de escritorio.
6. Mantener `autoSend: false` hasta revisión explícita del usuario.

### 6. Puente Desktop (`desktop-bridge/`)

- `notifications.mjs`: contrato `kort.personal.alert` con urgencia por modo.
- `nl-resolver.mjs`: aceptar borrador, snooze, recordar, tarea, bloque calendario, cambio de modo.

## Punto de entrada

```js
import { createPersonalAssistant } from "./src/personal-assistant/index.mjs";

const pa = await createPersonalAssistant();
const state = await pa.refresh();
```

## Pruebas

```bash
node --test tests/personal-assistant/*.test.mjs
node --test tests/*.test.mjs
```

## Checklist de seguridad (v0)

- [x] Sin secretos ni tokens en el repositorio
- [x] Fixtures 100 % ficticias
- [x] `untrusted_data` en contenido de correo
- [x] Envío Gmail y mutaciones Calendar bloqueados por defecto
- [x] Recibos `ActionReceipt` con SHA-256
- [x] Cifrado AES-256-GCM para preferencias/credenciales de prueba
- [x] Acciones externas requieren autorización humana
- [x] OAuth documentado sin credenciales embebidas