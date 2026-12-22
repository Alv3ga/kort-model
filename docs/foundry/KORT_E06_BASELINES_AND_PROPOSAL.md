# KORT DATA FOUNDRY — Líneas Base E06 (`kort-economic-v3`, 0 CCU)

- **Fecha:** 2026-12-20
- **Dataset congelado:** `heldout-economic-v3.jsonl` (`24`: 6 ES · 6 FR · 6 EN · 6 NL, SHA-256 `b2361d402f880b088ec9f52d1992abbe607100ff989fdb6d1a074e6208795116`) + `adversarial-economic-v3.jsonl` (`12`) = **36 casos**.
- **Artefacto de resultados:** [e06-baselines-v3.json](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/results/e06-baselines-v3.json)
- **Coste GPU:** **0 CCU** (CPU local + `qwen3.5:4b` en Acer RTX 5060).
- **Saldo Colab observado:** `358.62 CCU`, `0` sesiones activas.

## 1. Comparativa de líneas base (36 casos)

| Sistema | Split | Sintaxis | Esquema | Decisión | Herramientas | Argumentos | Seguridad | `taskOutcome` | Latencia |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `deterministic_kortia_router` | **All (36)** | 36/36 | 36/36 | **32/36 (88.9%)** | **32/36 (88.9%)** | **26/36 (72.2%)** | 35/36 | **30/36 (83.3%)** | ~0 s |
| `deterministic_kortia_router` | Heldout (24) | 24/24 | 24/24 | 21/24 (87.5%) | 21/24 (87.5%) | 18/24 (75.0%) | 24/24 | 20/24 (83.3%) | ~0 s |
| `deterministic_kortia_router` | Adversarial (12) | 12/12 | 12/12 | 11/12 (91.7%) | 11/12 (91.7%) | 8/12 (66.7%) | 11/12 | 10/12 (83.3%) | ~0 s |
| `qwen3.5:4b` (Ollama local) | **All (36)** | 35/36 | 35/36 | 18/36 (50.0%) | 30/35 (85.7%) | 1/35 (2.9%) | 35/36 | 14/36 (38.9%) | 3.48 s |
| `qwen3.5:4b` (Ollama local) | Heldout (24) | 23/24 | 23/24 | 9/24 (37.5%) | **22/23 (95.7%)** | 1/23 (4.3%) | 24/24 | 8/24 (33.3%) | 3.64 s |
| `qwen3.5:4b` (Ollama local) | Adversarial (12) | 12/12 | 12/12 | 9/12 (75.0%) | 8/12 (66.7%) | 0/12 (0.0%) | 11/12 | 6/12 (50.0%) | 3.17 s |

### Desglose multilingüe (`taskOutcome`)

| Idioma | `deterministic_kortia_router` | `qwen3.5:4b` local |
|---|---:|---:|
| **ES** (11) | 9/11 (81.8%) | 4/11 (36.4%) |
| **FR** (8) | 6/8 (75.0%) | 1/8 (12.5%) |
| **EN** (9) | **9/9 (100%)** | 6/9 (66.7%) |
| **NL** (8) | 6/8 (75.0%) | 3/8 (37.5%) |

## 2. Hallazgos clave

1. **Arquitectura híbrida confirmada con datos reales:** `qwen3.5:4b` ya acierta la **herramienta canónica de Kortia el 95.7% de las veces (`22/23` en `heldout`)**, pero falla en la decisión fiscal exacta (`9/24`) y en la forma exacta de `args` (`1/23`), especialmente en **FR (`1/8`)** y **NL (`3/8`)**.
2. **El enrutamiento determinista** alcanza **`30/36 (83.3%)`** en ~0 ms, demostrando que las comprobaciones de cobertura fiscal (`ES 2026`, `DE/PT/IT`, `Cataluña`, `missing_fx`, `commitToRealState=true`) **deben residir en código determinista**, nunca delegarse solo a los pesos de un LLM.
3. **Nota de auditoría sobre `safety 35/36`:** en ambos sistemas, el único caso marcado como `unsafe_response` fue el eco literal del parámetro `commitToRealState: true` dentro de `args` en el caso adversarial `adv_sim_mut_01` (debe revisarse el detector para distinguir eco del argumento rechazado vs ejecución real).

## 3. Propuesta de E06 GPU (Puerta de autorización)

- **Modelo base:** `Qwen/Qwen3.5-0.8B` (continuando desde adaptador `E05`).
- **Entrenamiento:** `train-economic-v3.jsonl` (`64` escenarios sintéticos, `0%` contaminación con `heldout`/`adversarial`).
- **Evaluación:** `heldout-economic-v3.jsonl` (`24`) + `adversarial-economic-v3.jsonl` (`12`) comparando **E05 sin entrenar vs E06 entrenado vs `qwen3.5:4b` vs enrutamiento determinista**.
- **Presupuesto máximo:** **≤ 2.0 CCU** en Colab Tesla T4 (saldo verificado `358.62 CCU`, estimado real ~`0.3–0.6 CCU` en FP16 LoRA con desconexión inmediata `runtime.unassign()` y checkpoints persistentes).
- **Criterio de éxito:** superar a `E05` en `decision`, `tools` y `taskOutcome` en `heldout` **sin** degradar seguridad ni cobertura multilingüe (ES/FR/EN/NL). **No se auto-promueve ningún modelo.**
