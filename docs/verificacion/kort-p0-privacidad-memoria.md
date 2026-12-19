# P0 — Privacidad de memoria (purga de aplicación)

Base: PR #41, rama `cursor/kort-integrada-v2-assets-wealthos-dae0`, SHA `b220ce6fbed8b807288e4ec30006979d6f543c5e`.
Mandato: comentario `#issuecomment-7864202454` en `Alv3ga/kort-model`.

## Contrato de eliminación

| Nivel | Qué hace Kort | Qué no hace |
| --- | --- | --- |
| Borrado lógico (`forget`) | Oculta el recuerdo activo y deja tombstone | No borra historial, recibos ni turnos |
| Purga de aplicación (`purgeData`) | Elimina valor actual, versiones anteriores, recibos asociados, turnos de sesión y copias en reglas procedimentales controladas por Kort | No afirma destrucción física |
| Destrucción forense | Fuera de alcance | Node/OS, SSD, TRIM, wear-leveling, copias del sistema de ficheros |

## Alcance verificado

- `src/memory-store.mjs`: memoria, historial de versiones y recibos locales
- `src/session.mjs`: historial de turnos persistente y sesión en memoria
- `src/conversation.mjs`: no reescribe la petición sensible de purga; no confirma en global si falla sesión o reglas
- `src/procedural-rules-store.mjs`: almacén secundario si una regla copia el secreto
- Diario `purga-memoria.journal`: recuperación fail-closed; se sella si el perfil está cifrado; se destruye al completar
- Temporales `*.tmp` de escritura atómica de esos almacenes

## Limitaciones declaradas

- RAG (`src/rag/*`) indexa documentos autorizados, no el almacén conversacional de recuerdos
- Trabajos (`src/jobs/kort-jobs.mjs`), misiones, puente WealthOs/Kortia y observador Founder no forman parte del ciclo de recuerdos
- Credenciales OAuth y `credential-store` son secretos de cuenta, no recuerdos
- Sync del asistente personal es un mapa en proceso, no el `memoria.json` de Kort
- La purga de aplicación no garantiza irrecuperabilidad forense en SSD/OS
- Un perfil en texto claro deja el diario de recuperación en claro solo mientras la transacción está incompleta; al terminar se sobrescribe y borra

## Pruebas

`tests/memory-privacy-purge.test.mjs` cubre versiones anteriores, valores cortos, reinicio, cifrado, fallos de escritura, recuperación, concurrencia y no reintroducción de la petición.
