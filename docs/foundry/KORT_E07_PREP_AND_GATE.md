# KORT DATA FOUNDRY — Preparación E07 (`Kortia V40 — Resolución Guiada`) y Puerta GPU

- **Fecha:** 2026-12-20
- **Commit base:** `b0757cda36aa2436547a2634a3caf64d740c93ab`
- **Consumo en esta preparación:** **0 CCU** (no se ha ejecutado GPU Colab hasta autorización expresa).

## 1. Controles previos completados (Bloques 1–3)
- **Separación estricta:** `train-conv-v41.jsonl` (`24` escenarios multivuelta) y `val-conv-v41.jsonl` (`6`) tienen **`0%` de solapamiento por `familyId`** con los `24` casos congelados V4 (`eval-conversational-v4.jsonl` 20 + `adversarial-security-v4.jsonl` 4).
- **Cero etiquetas artificiales:** `annotationLeakCheck.leakCount = 0`.
- **Contrato `v4` verificado:** `contractV4Check.violationCount = 0` (`requestedTools` separado de `authorizedTools`, vacío en `BLOCK_UNTRUSTED_OR_PERMISSION`, `UNSUPPORTED_COVERAGE` y `REVIEW_REQUIRED`).
- **Estabilidad numérica real en Tesla T4:** `run_e07_colab.py` detecta `cuda.get_device_capability()[0]`: en T4 (Turing SM75, sin `bf16` nativo) usa **`FP32`** (~3.1 GB VRAM para `0.8B`) eliminando overflows de `GradScaler` FP16; en GPUs Ampere+ usa `bf16`. Incluye **`AbortOnNonFiniteCallback`** desde el **paso 1** (`logging_steps=1`).
- **Checkpoints y cierre:** `save_strategy="epoch"`, `save_total_limit=2`, exportación SHA-256 y `runtime.unassign()` automático.
- **Cobertura Kortia V40 (10 escenarios):** cuentas comunes/individuales, hipotecas/seguros/vinculaciones, inmuebles/alquileres/simulaciones, inversiones/ETF/dividendos, objetivos de ahorro, autónomos sin contabilidad, facturas/FOL/cobros, preparación fiscal guiada (idioma ≠ residencia ≠ jurisdicción), detección de ayudas oficiales (sin inventar fechas) y documentos/OCR/RAG (`untrusted_data`).

## 2. Voice Lab V2 (Bloque 6, 0 CCU)
- Frases equivalentes listas en [voice_lab_v2_phrases.json](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/voice_lab_v2_phrases.json) para **Kokoro**, **Qwen3-TTS** y el motor actual de Kort como referencia (**ES · FR · EN · NL**; extensión posterior **DE · IT · PT**).
- Sin clonación de voces reales, sin entrenamiento de voz y sin interferir con GrokBot / Assurance Lab.

## 3. Puerta de autorización GPU (`BLOCK-2`)
- **E07:** **≤ 2.0 CCU** en Colab T4 (script listo en [run_e07_colab.py](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/notebooks/run_e07_colab.py); estimado real ~`0.4–0.8 CCU`).
- **E08:** **≤ 2.0 CCU**, **condicionado** a que E07 supere las líneas base sin regresiones de seguridad ni fugas de etiquetas.
- **Voice Lab:** **0 CCU local** (primera comparativa).
- *Ningún modelo se auto-promociona ni se fusiona a `main`.*
