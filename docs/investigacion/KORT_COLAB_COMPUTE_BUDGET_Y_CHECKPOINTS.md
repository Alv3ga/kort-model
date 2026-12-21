# Presupuesto Mensual de Cómputo Google Colab (Google AI Pro · 200 CCU) y Arquitectura de Checkpoints

**Fecha:** 20 de diciembre de 2026 · **Rama:** `lab/kort-data-foundry-v1` · **Estado:** Política e infraestructura implementadas; verificación de saldo real pendiente de inicio de sesión de Alberto en Google Colab.

---

## 1. Estado de verificación de la cuenta real

| Campo | Documentación oficial Google AI Pro | Estado real verificado en cuenta | Acción necesaria |
|---|---|---|---|
| **Plan** | Google AI Pro (planes elegibles incluyen Colab) | `PENDIENTE DE VERIFICACIÓN` | Iniciar sesión en Google Colab |
| **Asignación mensual** | **200 CCU / mes** (caducan a los **90 días**, no reembolsables ni transferibles) | `PENDIENTE` (navegador no autenticado en `colab.research.google.com`) | Revisar *Entorno de ejecución → Ver recursos* |
| **Fecha de renovación** | Mensual según fecha de facturación de Google AI Pro | `PENDIENTE` | Revisar *Ver recursos* / Google One Facturación |
| **Tasas reales por acelerador** | Dinámicas (Google no publica tabla estática fija; se muestran en *Ver recursos*) | `PENDIENTE` (se usan rangos de referencia conservadores hasta verificar) | Anotar CCU/h visibles sin arrancar GPU |
| **Compras adicionales** | Packs Pay-As-You-Go opcionales (100 CCU ≈ \$9.99 / 500 CCU ≈ \$49.99) | **BLOQUEADAS (`autoPurchaseAllowed = false`)** | Prohibido comprar sin autorización explícita |

### Cómo registrar el saldo real verificado (sin gastar 0.01 CCU)

1. Abrir [https://colab.research.google.com/](https://colab.research.google.com/) con la cuenta de Google AI Pro de Alberto (o iniciar sesión en la pestaña del navegador integrada para que el inspector lea los datos).
2. **Sin conectar una GPU**, abrir el menú superior **Entorno de ejecución → Ver recursos** (o icono de cuenta / *Gestionar suscripción*) y anotar:
   - Saldo disponible actual de **unidades de cómputo (CCU)**.
   - **Fecha de renovación** mensual.
   - Tasa estimada de consumo por hora (CCU/h) mostrada para CPU, T4, L4 y A100.
3. Registrar los valores reales en el ledger durable:

```bash
node lab/data-foundry/verify-compute-budget.mjs --verify --ccu 200 --renewal 2027-01-20 --t4 1.5 --l4 2.5
```

---

## 2. Matriz de aceleradores y regla CPU-first / Local-first

Alberto dispone de infraestructura local (**Acer RTX 5060 8 GB VRAM / 32 GB RAM + CPU local** y **Pixel 10**) a **0 CCU**. Ninguna carga que pueda ejecutarse localmente o en CPU debe consumir unidades de Colab.

| Entorno / Acelerador | Coste CCU/h (estimado ref.) | Horas equiv. por 200 CCU | Política Kort Data Foundry |
|---|---:|---:|---|
| **Local CPU (Acer)** | **0.00 CCU/h** | Ilimitado | **OBLIGATORIO por defecto** para datasets, SHA-256, escaneo PII, motores Kortia, gobernanza Founder y cuantización GGUF. |
| **Local RTX 5060 (8 GB VRAM)** | **0.00 CCU/h** | Ilimitado | **OBLIGATORIO por defecto** para inferencia Ollama (`qwen3.5:4b`, `qwen3:8b`, `gemma3:4b`), smoke tests QLoRA `0.8B` y ablaciones locales. |
| **Colab CPU** | ~0.00–0.08 CCU/h | ~2 500+ h | Preparación de notebooks, verificación de archivos en Drive y empaquetado sin GPU. |
| **Colab NVIDIA T4 (16 GB)** | ~1.10–1.80 CCU/h *(planif: 1.50)* | ~110–180 h | **Acelerador GPU principal** para QLoRA `0.8B`/`2B`/`4B`, DPO ligero y evaluaciones LLM en lote. |
| **Colab NVIDIA L4 (24 GB)** | ~1.70–3.00 CCU/h *(planif: 2.50)* | ~65–115 h | **Secundario controlado**: `bf16` / contexto >= 2048 en `4B`, o teacher Apache-2.0 de `8B–14B` para sintéticos/destilación. |
| **Colab TPU v5e-1** | ~2.50–3.50 CCU/h *(planif: 2.90)* | ~55–75 h | **Bloqueado por defecto** (no apto para QLoRA `bitsandbytes` estándar; solo cargas XLA específicas con permiso). |
| **Colab A100 (40/80 GB)** | ~5.30–15.00 CCU/h *(planif: 10–12)* | ~13–37 h | **BLOQUEADO por defecto**: exige `explicitHighTierApproval = true` y justificación escrita de hito crítico. |
| **Colab H100** | ~18.00+ CCU/h *(planif: 20.0)* | ~10 h | **PROHIBIDO en operación rutinaria**: quemaría todo el mes en una jornada. |

---

## 3. Presupuesto mensual de computación (base 200 CCU · escalable al saldo real)

Si el saldo real verificado difiere de 200 CCU (por consumo previo del ciclo o rollover de hasta 90 días), `computeBudgetCaps(availableCcu)` en `lab/data-foundry/compute-budget.mjs` recalcula automáticamente todos los topes proporcionalmente.

| # | Línea de trabajo (`workstream`) | % | CCU / mes | Horas est. T4 / L4 | Entorno primario (0 CCU) | Uso exclusivo de GPU Colab |
|---|---|---:|---:|---:|---|---|
| 1 | **Entrenamiento de Kort** (`kort_training`) | **45 %** | **90 CCU** | ~60 h T4 / ~36 h L4 | Acer CPU + RTX 5060 para SHA-256, tokenización y dry-run `0.8B` | QLoRA/LoRA/DPO sobre `Qwen3.5-0.8B/2B/4B` (Apache-2.0) sobre `sft-train-dev-v1.jsonl` (0 % PII, 0 % held-out). |
| 2 | **Optimización de modelos locales** (`local_model_optimization`) | **20 %** | **40 CCU** | ~26 h T4 / ~16 h L4 | 100 % local para GGUF Q4_K_M, `llama.cpp`, benchmarks Acer/Pixel | Merge LoRA, exportación FP16/BF16, destilación teacher→student `0.8B–2B` y ablaciones > 8 GB VRAM. |
| 3 | **Generación de datos sintéticos** (`synthetic_data_generation`) | **15 %** | **30 CCU** | ~20 h T4 / ~12 h L4 | 100 % local para `build-datasets.mjs`, filtro PII, dedup y teacher `4B–8B` | Solo lotes masivos o pares DPO con teacher Apache-2.0 (`>= 14B`) usando `ResumableJsonlRunner`. |
| 4 | **Mejora y evaluación de motores de Kortia** (`kortia_engines_eval`) | **5 %** | **10 CCU** | ~6.5 h T4 | **95 % Local CPU** (`< 1 ms` por caso: IVA/IRPF/RETA/hipotecas, Nivel D) | Solo evaluación en lote de prudencia financiera (`FINANCIAL_PRUDENCE_MISSING_DATA_OR_ENGINE`) sobre LLM candidato. |
| 5 | **Evaluación de Founder** (`founder_eval`) | **5 %** | **10 CCU** | ~6.5 h T4 | **95 % Local CPU** (FOL, recibos, contratos `founder-delegation-draft-v0`) | Solo red-teaming / prompt-injection adversarial y estrés de tool-calling pre-`evaluateModelSwap()`. |
| 6 | **Reserva de contingencia** (`contingency_reserve`) | **10 %** | **20 CCU** | ~13 h T4 | Bloqueada tras el 90 % (180 CCU) | Amortiguador ante desconexiones o subidas dinámicas de tasa; solo desbloqueable por Alberto. |
| | **TOTAL** | **100 %** | **200 CCU** | | | **Tope operativo automático: 180 CCU (90 %). `autoPurchaseAllowed = false`.** |

---

## 4. Priorización de alto valor, anti-redundancia y freno de gasto

Toda petición de cómputo pasa por `evaluateExperimentRequest()` en `lab/data-foundry/compute-budget.mjs`:

1. **Puerta CPU-first (`REDIRECT_TO_CPU_OR_LOCAL`):** cualquier tarea determinista (`dataset_build`, `manifest_sha256`, `pii_scan`, `kortia_formula_test`, `founder_fol_test`, `gguf_quantize_cpu`, etc.) queda bloqueada en GPU de pago y redirigida a `LOCAL_CPU` o `LOCAL_RTX_5060`.
2. **Puerta de valor verificable (`BLOCKED_LOW_VALUE_UNSPECIFIED`):** ninguna ejecución GPU arranca sin declarar `hypothesis`, `expectedGainMetric` y `baselineRef` (ej. `bank-v2-heldout-40`).
3. **Priorización dinámica (`BLOCKED_PRIORITY_THROTTLE`):** cuando el saldo restante cae por debajo del 40 %, se bloquean automáticamente experimentos exploratorios `P3_EXPLORATORY` para proteger hitos `P1_HIGH_VALUE` / `P2_STANDARD`.
4. **Deduplicación anti-redundancia (`BLOCKED_REDUNDANT_EXPERIMENT`):** se calcula un fingerprint SHA-256 sobre `(workstream, taskType, baseModel, datasetSha256, hyperparams, evalTarget)`. Si ya existe una ejecución completada, aprobada o en curso equivalente, se bloquea salvo justificación explícita de re-ejecución.
5. **Techo duro y cero compras (`BLOCKED_BUDGET_EXCEEDED`):** si `estimatedCcu > remainingTotalCcu`, se detiene con `autoPurchaseAllowed = false` y `requiresHumanTopupApproval = true`.

---

## 5. Checkpoints y recuperación de experimentos

Implementado en tres capas coordinadas:

1. **Gestor local / Node (`lab/data-foundry/checkpoint-manager.mjs`):**
   - `openExperimentCheckpointManager`: escritura atómica (`writeAtomic`), sello **SHA-256** del payload, puntero `latest.json`, rotación `keepLastN = 3` y **fallback automático al último checkpoint íntegro** si el más reciente quedó truncado o corrupto tras un corte.
   - `runResumableBatch`: procesamiento por lotes idempotente para generación sintética, evaluaciones Kortia/Founder y benchmarks; si hay caída o se alcanza `maxCcuForRun`, reanuda exactamente en el primer ítem no completado sin duplicar trabajo ni gasto.
2. **Runtime Python para Google Colab (`lab/data-foundry/colab_checkpoint_runtime.py`):**
   - Persistencia directa en Google Drive (`/content/drive/MyDrive/kort-foundry-checkpoints/<run_id>`).
   - `preflight_check()`: verifica acelerador real (`nvidia-smi`), bloquea A100/H100 accidentales, verifica `run_registry.json` anti-redundancia y localiza el último checkpoint válido.
   - `build_hf_trainer_callback()`: guarda por pasos y por tiempo (`save_every_minutes = 12`), sella cada carpeta `checkpoint-<step>` con `kort_checkpoint_manifest.json` (SHA-256 por archivo) y detiene limpiamente el entrenamiento (`control.should_training_stop = True`) al 92 % de `max_ccu_for_run`.
   - `ResumableJsonlRunner`: equivalencia Python para lotes sintéticos/evaluaciones en Colab con `fsync` y estado atómico.
   - `safe_unassign_colab_runtime()`: ejecuta `google.colab.runtime.unassign()` en `finally:` para liberar la GPU inmediatamente y evitar quemar CCU por inactividad.
3. **Notebook piloto actualizado (`lab/data-foundry/notebooks/kort-data-foundry-v1-pilot.ipynb`):**
   - Mantiene `RUN_AUTHORIZED_PILOT = False` y verificación SHA-256 estricta de `sft-train-dev-v1.jsonl` (0 % held-out, 0 % PII).
   - Integra montaje de Google Drive, `MAX_CCU_FOR_RUN = 5.0`, `ALLOW_HIGH_TIER_GPU = False`, reanudación automática `trainer.train(resume_from_checkpoint=resume_path)` y desconexión limpia automática.
