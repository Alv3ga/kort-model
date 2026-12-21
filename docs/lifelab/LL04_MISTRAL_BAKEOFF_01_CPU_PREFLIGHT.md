# LL04-MISTRAL-BAKEOFF-01 · Preflight CPU-only

Encargo autorizado de preflight. **No mergear a `main`. No promover motores. No cambiar gates.**

## ACK de alcance

- 0 GPU
- 0 API de pago
- 0 CCU adicionales
- 0 descarga de pesos
- 0 inferencia real GPU/API
- 0 nuevo entrenamiento
- Attempt 4 / `E08-P2` permanece en cuarentena (`NO-GO`)
- Splits sellados intactos: `test_final_independent.jsonl`, `m04_p1_blind_test.jsonl`

## Base reconciliada

| Ref | HEAD | Rol |
| --- | --- | --- |
| PR #59 `feat/ll04-dynamic-model-registry-router` | `f3924fdb8cf5e4a5f3ce7a38c74f0c9cf0d45a0b` | Base limpia de este preflight |
| PR #60 `feat/ll20-specialist-intelligence-factory` | `30b6722cffea49fcd885e2961b1e5fd92a15511b` | Apilado sobre #59; no se incorpora |
| `main` | `68e01345b19e6358a872e7b3b6e8a350d578a35d` | Fuera de alcance |

`multi-engine-benchmark.mjs` queda como smoke test sintético de contratos. Sus rankings **no** son evidencia de inteligencia.

WealthOs/Kortia sigue siendo el oráculo determinista externo de finanzas/fiscalidad. Este preflight no copia motores WealthOs ni abre `Alv3ga/WealthOs`. En el árbol LL04 no hay referencia a Arena LL19.

## Cuaderno Colab CPU

`notebooks/LL04_MISTRAL_BAKEOFF_01_Colab_CPU.ipynb` corre en el runtime CPU gratuito de Colab (metadata `accelerator: CPU`, sin GPU). No entrena, no descarga pesos y deja la celda de Ollama desactivada.

Abrir en Colab: https://colab.research.google.com/github/Alv3ga/kort-model/blob/feat/ll04-mistral-bakeoff-01-cpu-preflight/notebooks/LL04_MISTRAL_BAKEOFF_01_Colab_CPU.ipynb

## Comando reproducible

```bash
node --test tests/dynamic-model-registry-ll04.test.mjs tests/ll04-mistral-bakeoff-cpu-preflight.test.mjs tests/ll04-colab-notebook.test.mjs
node scripts/ll04-mistral-bakeoff-cpu-preflight.mjs --write
```

## Adaptadores de referencia (dry-run)

1. `qwen3.5:4b` — baseline E08-P3 (prompt intermedio + JSON Schema restringido)
2. `gemma3:4b` — referencia Gemma
3. `mistral-5-nano` — contrato, sin pesos ni API
4. `mistral-5-flash` — contrato, sin pesos ni API

## Viabilidad técnica y presupuesto compartido

Esta fase consume **0 CCU** del presupuesto compartido Kort / Kortia / Founder.

| Concepto | Esta fase | Siguiente fase (no autorizada) |
| --- | --- | --- |
| GPU | 0 | Solo local RTX 5060/CPU si Founder lo autoriza |
| API de pago | 0 | 0 salvo autorización explícita |
| CCU adicionales | 0 | 0 si la comparación es local |
| Entrenamiento | 0 / NO-GO | Sigue NO-GO para Attempt 4 |
| Inferencias live | 0 | Estimación: 4 adaptadores × 180 transiciones = 720 turnos |

La comparación real de modelos permanece bloqueada hasta una inferencia local autorizada. Mistral 5 Nano/Flash no tienen tag Ollama verificado en este repositorio.

## Declaración

**NO se ejecutó inferencia real GPU/API.**
