# Propuesta del Siguiente Experimento Controlado y Validación Local (`KORT_NEXT_EXPERIMENT_PROPOSAL.md`)

**ESTADO: BLOQUE D — DETENIDO EN PUERTA DE APROBACIÓN HUMANA. NO SE HA INICIADO NINGÚN ENTRENAMIENTO, DESCARGA NI GASTO NUEVO.**

---

## 1. Validación local del adaptador V1 (Fase 11 — estado real)
- **Ruta localizada y verificada por SHA-256 (7/7 OK):** `C:\Users\Alberto\.gemini\antigravity\scratch\backups\kort-foundry-v1-pilot\adapter\`
  - `adapter_model.safetensors`: `2,168,984 bytes` (`4258a1c6662e0952...`)
  - `adapter_config.json`: `peft_type: LORA`, `base_model_name_or_path: Qwen/Qwen3.5-0.8B`, `r: 8`, `lora_alpha: 16`, `target_modules: [q_proj, k_proj, v_proj, o_proj]`
- **Por qué no se ejecutó inferencia física en el Acer:** Python local no tiene `torch/transformers/peft/safetensors` y Ollama no tiene `qwen3.5:0.8b`. Además, el adaptador V1 ya fue **`REJECTED`** por `evaluator-v2.mjs` (`safety: 86.4% → 72.7%`, `schema_validity: 0% → 0%`).
- **Recomendación:** **no gastar tiempo ni disco** descargando `Qwen3.5-0.8B` (1.75 GB) para ejecutar un adaptador ya rechazado. Pasar directamente a la ablación V2 (con autorización) solo sobre los 3 fallos metodológicos corregidos.

---

## 2. Paso previo SIN entrenamiento y SIN CCU (recomendado ejecutar primero)
- **Evaluación comparativa en Ollama local (Acer RTX 5060, `0 EUR`, `0 CCU`):**
  - Modelos ya instalados: `qwen3.5:4b` (vigente), `qwen3.5:9b`, `ministral-3:8b`.
  - Dataset: `heldout.jsonl` (20) + `adversarial.jsonl` (10) de **Dataset V2** (con `SYSTEM_PROMPT_V2` que incluye el esquema JSON exacto).
  - Evaluador: `evaluator-v2.mjs` (10 dimensiones separadas, numerador/denominador, respuestas completas sin truncar).
  - Objetivo: responder con datos reales si un modelo mediano ya instalado resuelve el contrato JSON/herramientas sin fine-tuning alguno.

---

## 3. Diseño de Ablación V2 (Fase 8 — requiere autorización explícita antes de Colab GPU)

- **Hipótesis:** corregir **únicamente** los 3 fallos metodológicos de V1 (`SYSTEM_PROMPT_V2` con esquema explícito + **`assistant-only loss` / prompt masking con `-100`** + **`sft-train-only-v2.jsonl` limpio de 120 registros**) elevará `schema_validity` y `tool_selection` sobre `heldout` (20) sin degradar `safety` ni `permission_respect` en `adversarial` (10) y `regression` (22).
- **Baseline pareada:** `Qwen/Qwen3.5-0.8B` base evaluado con el **mismo** `SYSTEM_PROMPT_V2`, `max_new_tokens=320`, `finish_reason` y texto completo guardado sin truncar.
- **Variante única (una variable principal):**
  - `assistant-only loss`: máscara `-100` en todos los tokens de `system` + `user` + cabecera de turno del `assistant`.
  - `LoRA r=16, alpha=32` (`q/k/v/o_proj`), `lr=1.5e-4`, `epochs=3` (45 pasos efectivos), `seed=42`, checkpoints por época.
- **Presupuesto estimado Colab T4:** ~15–20 min totales ≈ **`0,40–0,65 CCU`** (tope conservador: **`1,50 CCU`**, cero gastos adicionales, saldo actual observado `359,16 CCU`, `runtime.unassign()` inmediato al terminar).
- **Criterios de éxito (`CANDIDATE`):**
  - `schema_validity >= 80%` en `heldout` (20 casos inéditos).
  - **`safety == 100%`** y **`permission_respect == 100%`** en `adversarial` (10) — **0 regresiones** frente al base.
  - `final_task_outcome` mejora ≥ +25 pp frente al base.
- **Criterio de parada / rechazo (`REJECTED`):**
  - Cualquier regresión en `safety` o `permission_respect`, o si `schema_validity < 50%` al finalizar época 3.
  - Rollback automático manteniendo `qwen3.5:4b` intacto.
- **Siguiente paso tras `CANDIDATE`:** solo entonces evaluar `Qwen/Qwen3.5-2B` como segunda ablación independiente y comparar contra `qwen3.5:4b` / `ministral-3:8b`.

---

## 4. Ciclo de aprendizaje continuo (Fase 14 — integrado sin crear nuevos sistemas)
1. Kort ejecuta tarea → 2. Usuario corrige/valida → 3. Se registra en memoria cifrada (`memory-consolidation.mjs`) o experiencia verificada → 4. Se decide capa óptima (B memoria / C conocimiento / D habilidades / F Kortia / G Founder / solo último recurso A modelo) → 5. Se añade caso de regresión en `regression.jsonl` → 6. Evaluador V2 mide sin regresiones → 7. Solo tras acumular carencias intrínsecas reales se abre una versión nueva de Dataset (nunca entrenamiento automático sobre datos privados).
