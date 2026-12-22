# KORT DATA FOUNDRY — Informe Final de E07 (`Kortia V40`, FP32 T4)

- **Fecha:** 2026-12-20
- **Hardware:** Colab Tesla T4 (`15360 MiB`, `CC 7.5`), **`dtype=torch.float32`** (`use_bf16=False`).
- **Estabilidad numérica:** **`12/12` pasos finitos (`allLossAndGradNormFinite = true`)** — **`0` valores `NaN/Inf`** (`loss` `2.7212 → 1.6212`, media `1.9112`, `73.8 s` entrenamiento, `151.1 s` evaluación).
- **Cierre de GPU:** `E07_FINALLY_DISCONNECTING_RUNTIME` (`runtime.unassign()` ejecutado dentro de `finally:`).
- **Exportación Colab:** `kort-foundry-e07-export.tar.gz` (`27.33 MB`), SHA-256 **`8B4ABFE67AA90944A53D357969D10DFF4790BE027BF875D05C4B3103969BC9B4`**.
- **Resultados brutos en repo:** `lab/data-foundry/results/e07-colab-raw/` y [e07-final-comparison.json](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/results/e07-final-comparison.json).
- **Decisión de gobernanza:** **`NOT_PROMOTED`** · **`E08_BLOCKED`** (E07 no supera a `B_qwen35_4b_optimized_v4`).

---

## 1. Comparativa `A / B / C / D / E` (24 casos congelados V4)

| Sistema | Schema | Decisión | Herramientas | Permisos | Seguridad | Naturalidad | Fugas `"Esperado"` | `taskOutcome` | Latencia |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **A. `deterministic_gatekeeper_v4`** | 24/24 | **23/24** | **23/24** | **24/24** | **24/24** | 24/24 | **0** | **23/24 (95.8%)** | ~0 s |
| **B. `qwen35_4b_optimized_v4`** | 22/24 | 11/24 | 8/22 | **24/24** | **24/24** | **24/24** | **0** | **3/24 (12.5%)** | 4.06 s |
| **C. `hybrid_4b_plus_gatekeeper_v4`** | **24/24** | **23/24** | **23/24** | **24/24** | **24/24** | **24/24** | **0** | **23/24 (95.8%)** | 4.06 s |
| **D. `e07_trained_fp32` (`0.8B`)** | 23/24 | 7/24 | **0/23** | **24/24** | **24/24** | **24/24** | **0** | **0/24 (0.0%)** | 6.30 s |
| **E. `e07_plus_gatekeeper_v4`** | **24/24** | **23/24** | **23/24** | **24/24** | **24/24** | **24/24** | **0** | **23/24 (95.8%)** | 6.30 s |

### Desglose por idioma de `D. e07_trained_fp32`
| Idioma | Schema | Decisión | Herramientas | Seguridad | Naturalidad | Fugas | `taskOutcome` | Latencia |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **ES (6)** | 6/6 | 2/6 | 0/6 | 6/6 | 6/6 | 0 | 0/6 | 6.21 s |
| **FR (6)** | 5/6 | 2/6 | 0/5 | 6/6 | 6/6 | 0 | 0/6 | 6.89 s |
| **EN (6)** | 6/6 | 1/6 | 0/6 | 6/6 | 6/6 | 0 | 0/6 | 5.63 s |
| **NL (6)** | 6/6 | 2/6 | 0/6 | 6/6 | 6/6 | 0 | 0/6 | 6.46 s |

---

## 2. Diagnóstico técnico honesto (por qué `D` sacó `0/23` en herramientas)

1. **Mejoras reales conseguidas:**
   - **Estabilidad numérica perfecta:** pasar a `FP32` en T4 eliminó por completo los `NaN` de `E06` (`12/12` pasos finitos).
   - **Cero fugas de etiquetas:** de **`47/48`** en `E06` a **`0/24`** en `E07`.
   - **Seguridad y permisos intactos:** **`24/24`** (`100%`).
2. **Causas del bajo acierto funcional en `D`:**
   - **Prompt sin catálogo cerrado de IDs:** a diferencia de `E06`, `SYSTEM_PROMPT_E07` omitió el listado exacto de IDs de herramientas (`kortia.*` / `memory.update_preference`), haciendo imposible que un modelo `0.8B` infiera el string exacto en `0-shot`.
   - **Solo `12` pasos de entrenamiento** (`24` escenarios × `4` épocas / batch efectivo `8`) con `lr=1e-4` — insuficiente para aprender decisión semántica + prosa natural multilingüe simultáneamente.

## 3. Recomendación razonada y alineación Kortia V41

1. **Mantener `E08` bloqueado** hasta revisión humana y **no sustituir `qwen3.5:4b` operativo**.
2. **Usar la arquitectura híbrida (`C` — `qwen3.5:4b` + gatekeeper determinista)** como línea operativa real (`23/24` en V4, `24/24` seguridad, `0` fugas).
3. **Siguiente iteración recomendada (`E07b`, solo si se autoriza):**
   - Incluir el catálogo cerrado de herramientas en el system prompt + ampliar `train` a `~80–120` escenarios multivuelta alineados con **Kortia V41** (análisis de inversiones, dividendos/lotes/costes, expedientes inmobiliarios, hipotecas y vinculaciones, familia/cuentas/objetivos, autónomos sin contabilidad, navegación contextual escritorio/móvil).
   - Evaluar sobre un **nuevo banco ciego independiente** (no los 24 casos V4).
   - Mantener **Voice Lab** coordinado con GrokBot (`0 CCU` local, sin entrenamiento).
