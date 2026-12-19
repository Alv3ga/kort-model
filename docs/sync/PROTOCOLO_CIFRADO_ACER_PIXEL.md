# Protocolo cifrado Acer ↔ Pixel (Frente J)

Repositorio público: solo fixtures sintéticas. Este módulo no abre servicios a Internet, no usa datos personales reales y no sustituye el runtime diario.

## 1. Auditoría del protocolo previo

En `cursor/kort-consolidacion-candidata-v1-e235` ya existía un sync v0:

| Pieza | Ruta | Qué cubría | Hueco respecto a Frente J |
|-------|------|------------|---------------------------|
| Contrato | `src/personal-assistant/adapters/base.mjs` `createSyncContractSkeleton()` | Emparejamiento local, GCM, anti-replay, merge | Solo documental |
| Cripto / transporte | `src/personal-assistant/sync/` | AES-256-GCM, HKDF sobre secreto efímero, seq+nonce, HTTP loopback, vector clock | Sin X25519, sin SAS, sin rotación/revocación; el secreto de emparejamiento viaja en JSON; kinds limitados a preference/memory/alert/receipt |
| Pruebas | `tests/personal-assistant/sync-e2e.test.mjs` | Loopback, convergencia, tamper/replay de laboratorio | No cubre móvil perdido, memoria autorizada ni colecciones de continuidad |
| Docs | `docs/verificacion/kort-sync-acer-pixel-oauth-v0.md` | Guía v0 + OAuth | Permite LAN/`allowLan`; no describe rotación ni filtro de memoria |

Frente J **recupera** AES-256-GCM, HKDF, anti-replay, merge por reloj vectorial y bind loopback, y los **aísla** en `src/device-sync/` con las piezas que faltaban. El módulo v0 permanece intacto para no regresionar `tests/personal-assistant/sync-e2e.test.mjs`.

## 2. Alcance de este protocolo

Implementación: `src/device-sync/`.
Pruebas: `tests/device-sync-acer-pixel.test.mjs`.
Transporte por defecto: bus en memoria (Acer virtual ↔ Pixel virtual).
Transporte opcional de laboratorio: HTTP solo en `127.0.0.1` / `::1` / `localhost`. LAN RFC1918 exige `allowIsolatedLan: true`. `0.0.0.0` y direcciones públicas se rechazan.

No hay relay, CDN, nube ni payload en claro de continuidad.

## 3. Emparejamiento verificado

1. Cada nodo genera identidad X25519 de largo plazo.
2. Acer publica una oferta efímera (`pairingId`, identidad, efímera, caducidad). No incluye estado personal.
3. Pixel responde con su identidad y efímera.
4. Ambos calculan `IKM = X25519(efímeras) || X25519(identidades)`.
5. El código SAS de 6 dígitos sale de SHA-256(IKM, identidades, pairingId). El humano (o el arnés de prueba) confirma que ambos muestran el mismo SAS.
6. Pixel envía `pair_confirm` con MAC del SAS. Sin SAS coincidente no hay sesión.
7. La clave de sesión AES-256 sale de HKDF-SHA256(IKM, sessionId, época).

Un dispositivo no emparejado no puede sincronizar. Una oferta caducada o ausente se rechaza.

## 4. Cifrado autenticado y anti-replay

Cada mensaje de continuidad viaja en un sobre:

- `sessionId`, `epoch`, `from`, `to`, `seq`, `nonce`
- AES-256-GCM con AAD que liga esos campos
- secuencia estrictamente creciente por emisor
- nonce único por sesión

El receptor **primero** verifica el tag GCM y **después** actualiza el guarda anti-replay, para que un paquete basura no adelante la secuencia. Manipular ciphertext o tag produce `Manipulación detectada`. Reenviar un sobre ya aceptado produce rechazo por replay o secuencia.

## 5. Rotación y revocación

- **Rotación:** cualquiera de los pares propone nuevas efímeras. El ACK viaja aún con la clave vigente; después ambos derivan la época `n+1`, ponen la secuencia a cero y rechazan sobres de la época anterior.
- **Revocación (móvil perdido):** Acer marca el `deviceId` del Pixel como revocado y borra la sesión. Cualquier trama posterior de ese identificador se rechaza aunque el Pixel intente reconectar. Si el enlace sigue vivo, se envía `revoke` cifrado antes de borrar.

## 6. Continuidad de estado

Colecciones sincronizables:

| Colección | Contenido |
|-----------|-----------|
| `conversations` | Hilos y turnos sintéticos |
| `reminders` | Recordatorios |
| `agenda` | Eventos de agenda |
| `notifications` | Avisos locales |
| `memory` | Solo entradas con `syncable: true` **y** `authorized: true` |
| `jobs` | Estado `kort_jobs` / misiones (`state`, `checkpoint`) |

Cada escritura local genera un evento idempotente `{writerId}:{writerSeq}`. El almacén aplica:

- reloj vectorial (causalidad)
- LWW determinista si hay concurrencia (`updatedAt`, luego `writerId`, luego `eventId`)
- lápidas
- cursores por escritor para reanudar tras un corte

Tras un corte de red el emisor conserva el registro de eventos. Al reconectar, cada par pide `writerSeq` mayor que el cursor remoto. Un evento ya aplicado se ignora: no se duplica ni se pierde.

### Filtro estricto de memoria

Nunca cruzan el enlace:

- memoria sin marca explícita `syncable` + `authorized`
- `private`, `secret` o `classification` privada/secreta
- payloads con claves de secreto (`token`, `password`, `credential`, `apiKey`, …)

El filtro se aplica al exportar **y** al importar.

## 7. Pruebas

```bash
node --test tests/device-sync-acer-pixel.test.mjs
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
```

Cubren emparejamiento, rechazo de no emparejado, tampering, replay, revocación de Pixel perdido, reconexión sin duplicar ni perder, filtro de memoria, continuidad de colecciones, rotación y bind aislado.

## 8. Límites

- Laboratorio con dispositivos virtuales; no empareja un Pixel físico en esta VM.
- No cablea el protocolo al `--serve` diario ni abre puertos en la app.
- No transfiere Gmail, Calendar, tokens OAuth ni memoria real del perfil.
