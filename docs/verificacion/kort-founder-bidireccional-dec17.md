# Verificación · Puente bidireccional Kort ↔ Founder (solo lectura + borradores)

Fecha: 2026-12-17  
Rama: `grok/kort-founder-bidireccional`  
Base de integración: `grok/kort-pr11-harness-consolidacion` ([PR #12](https://github.com/Alv3ga/kort-model/pull/12))

## Resumen

Se añadió una **capa de puente** (`src/founder-bridge.mjs`) sobre la lectura existente de Founder (`founder-status.mjs`), sin nuevos servidores ni chats paralelos. Kort puede consultar proyectos, detectar bloqueos, recomendar prioridades de forma determinista y preparar **borradores de delegación** con `dispatch: false` y `requiresHumanApproval: true`. Founder conserva autorización y ejecución.

Se revisó PR #12: el núcleo de conversación local, `writeAtomic`, memoria editable y cadena de recibos permanecen intactos; el puente solo consume el mismo `loadFounderStatus` / snapshot / observador en solo lectura.

## Diseño (contrato público)

| Capacidad | Módulo | Efectos secundarios |
| --- | --- | --- |
| Lectura de proyectos y evidencias | `consultProjects` | Ninguno |
| Bloqueos (`ausente` / `desactualizado` / `en_curso` / `terminado`) | `blockersFromStatus` | Ninguno |
| Prioridades explicables | `recommendPriorities` | Ninguno |
| Borrador de delegación | `prepareDelegationDraft` | Solo texto + recibo `fallida:delegar` |

Contrato documentado en `data/contracts/founder-puente-v0.json`.

Intenciones de conversación nuevas (deterministas, sin modelo):

- `consulta proyectos`, `qué está bloqueado`, `prioridades recomendadas`
- `prepara borrador de delegación para …`

## Separación de permisos

1. **Kort**: conversa, persiste memoria con recibos, analiza registro local, emite borradores.
2. **Founder**: valida identidad, autoriza trabajos y ejecuta acciones con impacto.
3. `transitionReceipt` impide confirmar `delegar` igual que `proponer` o `avisar`.

## Comandos ejecutados

```bash
node --test tests/*.test.mjs
node scripts/demo-finance.mjs
node scripts/harness.mjs
node scripts/eval-provider-contract.mjs
node --check scripts/kort.mjs scripts/run_eval.mjs scripts/harness.mjs scripts/eval-provider-contract.mjs
```

Resultados observados (Ubuntu, Node 20):

| Comando | Resultado |
| --- | --- |
| `node --test tests/*.test.mjs` | **77** pruebas: **76** pass, **1** skip (Windows), **0** fail |
| `node scripts/harness.mjs` | **7** casos, **0** fallos |
| `node scripts/eval-provider-contract.mjs` | Fase determinista: **7** casos, **0** fallos |

## Pruebas añadidas

- `tests/founder-bridge.test.mjs` — consulta, bloqueos, prioridades, borrador sin despacho.
- `tests/kort-founder-bidireccional.test.mjs` — reinicio memoria+recibos, delegación, proveedor sustituible.

Casos de harness: entradas `founder-bloqueos` y `founder-delegacion` en `data/eval/harness-v0.jsonl`.

## Arquitectura

```mermaid
flowchart LR
  subgraph kort [Kort local]
    INT[intents.mjs]
    CONV[conversation.mjs]
    MEM[memory-store.mjs]
    BRIDGE[founder-bridge.mjs]
    STATUS[founder-status.mjs]
  end
  subgraph founder [Founder — autoridad externa]
    OBS[Observador SQLite RO]
    GOV[Gobernanza y ejecución]
  end
  CONV --> INT
  CONV --> MEM
  CONV --> BRIDGE
  BRIDGE --> STATUS
  STATUS -.->|solo lectura| OBS
  BRIDGE -.->|borradores JSON| CONV
  GOV -.->|no invocado por Kort| OBS
```

---

Informe para repositorio **público**: sin datos personales, secretos ni rutas privadas.