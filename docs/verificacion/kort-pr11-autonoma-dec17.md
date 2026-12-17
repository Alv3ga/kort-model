# Verificación autónoma · PR #11 · harness independiente del modelo

Fecha: 2026-12-17  
Rama de trabajo: `grok/kort-pr11-harness-consolidacion`  
Punto de partida revisado: `conversacion-local-v0` @ `93f9bd6f88f828f6426ac19ed2ddaf2d61f242f3` ([PR #11](https://github.com/Alv3ga/kort-model/pull/11), borrador).

Commit de esta entrega: `4444df18dc2c0372c412ea01984116f1516b9e47`

## Resumen

Se consolidó un **harness determinista** separado del proveedor de modelo local (Ollama/Qwen u otro adaptador con el mismo contrato `complete(messages)`). La memoria editable, los recibos `solicitada` / `confirmada` / `fallida` y la abstención ante Founder no verificado permanecen en el núcleo (`conversation.mjs`, `memory-store.mjs`, `founder-status.mjs`) y **no dependen** de qué modelo responda el chat abierto.

Cambios principales:

- `src/model-provider.mjs`: fábricas `createOllamaProvider`, `createStubProvider`, sanitización de errores sin filtrar URLs.
- `src/kort-context.mjs`: ensamblado de turno reutilizable para harness, CLI y evaluación.
- Persistencia: `writeAtomic` con `fsync` del archivo temporal y del directorio (Unix).
- `scripts/eval-provider-contract.mjs`: evaluación reproducible (fase determinista en CI; fase `--live` opcional con Ollama local).
- Contrato documentado en `data/contracts/harness-modelo-v0.json`.

No se rediseñó interfaz, no hubo merge ni despliegue ni llamadas a APIs de pago.

## Comandos ejecutados (evidencia local)

Base del PR (antes de los commits de consolidación):

```bash
git checkout conversacion-local-v0   # 93f9bd6f88f828f6426ac19ed2ddaf2d61f242f3
node --test tests/*.test.mjs         # 59 pass, 1 skip (Windows), 0 fail
node scripts/demo-finance.mjs        # resumen verificable ficticio en stdout
# comprobar.py no está en este repositorio público
```

Tras consolidación (rama `grok/kort-pr11-harness-consolidacion`):

```bash
node --test tests/*.test.mjs
node scripts/demo-finance.mjs
node scripts/harness.mjs
node scripts/eval-provider-contract.mjs
node --check scripts/kort.mjs scripts/run_eval.mjs scripts/harness.mjs scripts/eval-provider-contract.mjs
```

Conteos observados en la última pasada (Ubuntu, Node 20):

| Comando | Resultado |
| --- | --- |
| `node --test tests/*.test.mjs` | **68** pruebas declaradas: **67** pass, **1** skip (`Windows envuelve la clave…`), **0** fail |
| `node scripts/demo-finance.mjs` | Resumen patrimonial ficticio (cifras por código) |
| `node scripts/harness.mjs` | **5** casos, **0** fallos |
| `node scripts/eval-provider-contract.mjs` | Fase determinista: **5** casos, **0** fallos |

## Arquitectura del harness independiente

```mermaid
flowchart LR
  subgraph nucleo [Núcleo Kort]
    INT[intents.mjs]
    CONV[conversation.mjs]
    MEM[memory-store.mjs]
    REC[receipts.mjs]
    FOU[founder-status.mjs]
  end
  subgraph proveedor [Proveedor sustituible]
    MP[model-provider.mjs]
    OLL[ollama-client.mjs loopback]
    STUB[stub en pruebas]
  end
  CTX[kort-context.mjs]
  HAR[harness.mjs / eval-provider-contract.mjs]

  HAR --> CTX
  CTX --> CONV
  CONV --> INT
  CONV --> MEM
  CONV --> REC
  CONV --> FOU
  CONV -.->|solo chat abierto| MP
  MP --> OLL
  MP --> STUB
```

**Reglas de desacople:**

1. Acciones con recibo (`guardar`, `corregir`, `borrar`) se resuelven en código; el proveedor no participa.
2. Consultas Founder usan `loadFounder` / snapshot / observador en solo lectura; sin verificación no se afirma trabajo autorizado.
3. Sustituir `modelProvider` (p. ej. de Ollama a stub) no reescribe `memoria.json` ni invalida recibos ya persistidos (prueba `tests/kort-context.test.mjs`).
4. Red acotada: Ollama solo en `http://127.0.0.1:11434`; servicio de conversación solo en `127.0.0.1` (sin cambios en esta entrega).

## Evaluación de Qwen local (y sustitución de proveedor)

### Sin modelo (CI y regresión rápida)

```bash
node scripts/harness.mjs
node scripts/eval-provider-contract.mjs
```

Casos: `data/eval/harness-v0.jsonl` (contrato de memoria, borrador, Founder, abstención sin Ollama).

### Con Ollama local (opcional, sin coste)

Requisitos: Ollama escuchando en `127.0.0.1:11434` y modelo instalado (p. ej. `qwen3.5:4b`).

```bash
node scripts/eval-provider-contract.mjs --live --model qwen3.5:4b --output runs/contrato_qwen.json
```

Casos live: `data/eval/kort-contract-live-v0.jsonl` — saludo corto, no fingir acciones sin recibo, no afirmar ejecución Founder. Se registra latencia por turno y `probe` con digest del modelo si Ollama lo expone.

Evaluación de piloto lingüístico separada (sin memoria del prototipo), sin cambios:

```bash
node scripts/run_eval.mjs --model qwen3.5:4b
```

## Privacidad y persistencia reforzadas

- Errores del proveedor pasan por `sanitizeProviderError` antes de mostrarse al usuario.
- `writeAtomic` fuerza volcado a disco del temporal y del directorio padre tras `rename`.
- Pruebas nuevas: sustitución de proveedor, recuperación tras reinicio, eval determinista del script de contrato.

## Relación con PR #11

El PR #11 declaraba 40 pruebas en su descripción inicial; la rama base ya contenía **59** pruebas Node al momento de esta sesión. Esta entrega añade cobertura de harness/proveedor sin alterar el contrato de recibos ni la interfaz publicada.

---

Informe generado en sesión autónoma para repositorio público: sin datos personales, sin secretos, sin rutas locales de otros proyectos.