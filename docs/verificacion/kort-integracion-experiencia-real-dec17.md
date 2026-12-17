# Verificación · integración real y primera experiencia (17 dic 2026)

Rama: `grok/kort-integracion-real-v0` (base: `grok/kort-founder-bidireccional`).

Integración: merge de `grok/kort-desktop-companion-design` (PR #13) sobre la cadena PR #12 + #14 ya presente en la base.

## Alcance

- Integración de PR #12 (harness), #13 (desktop-companion) y #14 (puente Founder) en una rama aislada.
- Estados estructurados (`founder-structured.mjs`) con códigos `NO_AUTHORIZED_WORK` ≠ `WORK_COMPLETED` / `terminado`.
- Detección determinista de acuses (`pendingAcksFromStatus`).
- Cinco preguntas de experiencia (`founder-experience.mjs`) con evidencia, frescura y abstención.

## Preguntas clave (fixtures sintéticas)

| Pregunta | Módulo | Evidencia mínima |
|----------|--------|------------------|
| ¿Cómo van mis proyectos? | `answerExperienceQuestion(PROJECTS)` | `lifecycle` + `code` por proyecto |
| ¿Qué está bloqueado? | `BLOCKED` | `blockersFromStatus` tipados |
| ¿Qué necesita mi autorización? | `AUTHORIZATION` | compuertas + `pendingAcks` |
| ¿Qué ha cambiado desde ayer? | `CHANGES` | historial 24h |
| ¿Qué me recomiendas hacer ahora? | `RECOMMEND` | prioridades + borrador |

Reglas verificadas en tests:

- `ageMs` / aviso `stale` cuando supera `OBSERVER_STALE_MS`.
- Abstención sin inventar estado si falta observador.
- Borradores con `dispatch: false` y `requiresHumanAuthorization: true`.
- Recibos de delegación en estado `fallida`; nunca se afirma ejecución sin recibo `confirmada` con `id`.

## Comandos

```bash
node --test tests/*.test.mjs
node scripts/harness.mjs
node scripts/eval-provider-contract.mjs
```

## Notas de seguridad

Repositorio público: solo fixtures en `data/demo/` y filas sintéticas en pruebas. Sin secretos ni rutas locales reales.