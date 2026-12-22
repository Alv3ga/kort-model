# Kort Data Foundry — Experiment Queue V1 (`KORT_EXPERIMENT_QUEUE_V1.md`)

- **Fuente de verdad estructurada:** [experiment-queue-v1.json](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/experiment-queue-v1.json)
- **Módulos reutilizados (sin infraestructura paralela):** `compute-budget.mjs`, `checkpoint-manager.mjs`, `evaluator-v2.mjs`
- **Saldo Colab observado:** `359,16 CCU` · `0` sesiones activas · `autoPurchaseAllowed: false`

## 1. Cola secuencial E01–E10

| ID | Estado | Experimento | Target | CCU est. / máx. | Decisión / Dependencia |
|---|---|---|---|---:|---|
| **E01** | `COMPLETED` | Auditoría piloto QLoRA V1 | `LOCAL_CPU` | 0.0 / 0.0 | Cerrado (`KORT_PILOT_V1_ROOT_CAUSE_REPORT.md`) |
| **E02** | `COMPLETED` | Reparación y tests Evaluator V2 | `LOCAL_CPU` | 0.0 / 0.0 | Cerrado (4/4 PASS, piloto V1 `REJECTED`) |
| **E03** | `READY` | Instrucciones, few-shot y JSON sin entrenar (`4b`/`9b`/`ministral-3:8b`) | `LOCAL_RTX_5060` | 0.0 / 0.0 | Depende: E02 *(0 CCU)* |
| **E04** | `QUEUED` | SFT QLoRA V2 (`assistant-only loss`, `train`-only 120 casos) | `COLAB_T4` | 1.5 / 2.0 | Depende: E03 *(en BLOCK-1)* |
| **E05** | `QUEUED` | Especialización herramientas reales de Kort | `COLAB_T4` | 1.5 / 2.0 | Depende: E04 *(en BLOCK-1)* |
| **E06** | `BLOCKED` | Interpretación motores Kortia (PR #154 `697a9d0`) | `COLAB_T4` | 1.5 / 2.0 | Depende: E05 + acceso WealthOs *(en BLOCK-1)* |
| **E07** | `QUEUED` | Memoria, correcciones, prudencia y Founder E2E | `LOCAL_RTX_5060` | 0.0 / 0.0 | Depende: E03, E06 |
| **E08** | `QUEUED` | Comparación pareada 0.8B/2B vs 4B/8B/9B | `LOCAL_OR_T4` | 1.0 / 2.0 | Depende: E07 |
| **E09** | `QUEUED` | Exportación, cuantización y validación local aislada | `LOCAL_RTX_5060` | 0.0 / 0.0 | Depende: E08 |
| **E10** | `QUEUED` | Compatibilidad CPU-only y móvil (Pixel 10) | `LOCAL_CPU` | 0.0 / 0.0 | Depende: E09 |

## 2. Propuesta de autorización — `BLOCK-1-E03-TO-E06`
- **Alcance:** ejecución secuencial y reanudable de `E03` (local, 0 CCU) → `E04` (1.5 CCU) → `E05` (1.5 CCU) → `E06` (1.5 CCU, solo si llega acceso a WealthOs PR #154).
- **Presupuesto conjunto máximo:** **`6,0 CCU`** (`4,5 CCU` estimadas + `1,5 CCU` reserva de contingencia; máx. **`2,0 CCU`** por experimento).
- **Parada automática fail-closed:** error crítico, agotamiento del presupuesto, falta de recursos, cualquier regresión en `safety`/`permission_respect`, o `schema_validity < 50%` al cierre de E04.
- **Estado:** **`authorized: false` — pendiente de autorización expresa de Alberto antes de activar GPU.**
