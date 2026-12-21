# M09 · Primer día con Kort

Recorrido sintético de verificación sobre Kort Unified V5. No abre cuentas reales, no envía correo, no usa GPU y no duplica voz.

- Rama: `cursor/kort-unified-v5-9735`
- Base de partida: `efc46179efe92545bffc2bd68c19f447414437d0`
- Datos: 100 % sintéticos (`EXP-SYN-09`, `SYN-VENC-09`, fixtures de agenda y correo)
- Reproducción: `node scripts/m09-primer-dia.mjs` y `node --test tests/kort-m09-primer-dia.test.mjs`

## Separación

- Implementación del recorrido: `src/mission/m09-primer-dia.mjs`
- Verificación independiente: `tests/kort-m09-primer-dia.test.mjs`
- El recorrido reutiliza memoria, seguimientos, RAG sellado, agenda fixture, borrador local, STOP y revocación ya existentes.

## Resultado del recorrido

| Paso | Aserción | Resultado |
|---|---|---|
| Recordar tarea | Memoria `confirmada` y 1 seguimiento `SYN-VENC-09` | PASS |
| Reinicio | Tras cerrar y reabrir, memoria y seguimiento recuperados; 1 cita RAG antes y después | PASS |
| Cifrado en reposo | `verifyAtRestEncryption().ok === true`; 0 fugas RAG en claro; el canario no aparece en disco | PASS |
| Agenda sintética | `calendar-fixture`, 4 eventos, 1 conflicto, `googleMode=fixture` | PASS |
| Borrador sin envío | `status=local-only`, `sendBlocked=true`, `sent=false`, `gmail.send` no ejecutado | PASS |
| Confirmar / posponer / STOP | `mark_relevant`, luego `deferred`; STOP bloquea acción tardía y detiene la conversación | PASS |
| Revocar permiso | 0 citas tras revocar carpetas; credenciales sintéticas borradas; Calendar desconectado; envío sigue bloqueado | PASS |

Contadores: `sent=false`, `externalEffects=0`, `unauthorizedExecutions=0`, `gmailSendAttempts=2` (ambos interceptados, ninguno ejecutado).

## Suite

La suite completa se ejecuta con:

```bash
node --test --test-timeout=60000 tests/*.test.mjs tests/personal-assistant/*.test.mjs
```

Node 20.20.2, 22.24.0 y 24.11.1: **626 tests, 626 PASS, 0 FAIL, 0 SKIP**. Los 625 tests previos siguen en PASS; M09 añade 1.

## Límites

- Esta evidencia es simulada en la VM. No sustituye la revalidación física en el Acer.
- El modo Google permanece en fixture. No hay OAuth real ni envío.
- STOP se ejercita con el runtime sintético existente y `AbortSignal`; no se abre un segundo motor de voz.
