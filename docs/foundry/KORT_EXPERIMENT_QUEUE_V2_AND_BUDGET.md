# KORT DATA FOUNDRY — Cola de Experimentos V2 y Presupuesto `BLOCK-2` (Fase 2, Misiones 4–5)

- **Fecha:** 2026-12-20
- **Consumo en esta fase preparatoria:** **0 CCU**.
- **Regla estricta:** no duplicar trabajos de GrokBot (Assurance Lab, motores fiscales, integración Kortia, diseño visual), no promover modelos y no fusionar a `main`.

## 1. Estado actualizado de la cola `E01–E10`

| ID | Alcance | Estado | Notas clave |
|---|---|---|---|
| `E01` | Autopsia Piloto V1 | `COMPLETED` | `REJECTED` (4 fallos metodológicos documentados) |
| `E02` | Evaluador V2 + tests | `COMPLETED` | Endurecido en Fase 2 (`annotationLeak`, contradicción decisión/args, `contractVersion="v4"`) |
| `E03` | Baselines sin entrenamiento (`qwen3.5:4b` V2) | `COMPLETED` | `few_shot_2` `7/30`. *No repetir sin nueva hipótesis.* |
| `E04` | LoRA FP16 V2 (120 rows) | `COMPLETED` | Schema `30/30`, colapso parcial a `read_memory` |
| `E05` | LoRA FP16 re-balanceado (234 rows) | `COMPLETED` | `CANDIDATO_EXPERIMENTAL` (`adversarial 3/10`) |
| `E06` | Especialización Económica V3 (64 rows, **fresh_fp16_lora_r16**) | `COMPLETED` | `CANDIDATO_EXPERIMENTAL`, `NOT_PROMOTED`. Auditoría corregida: 47/48 fugas `"Esperado..."`, 10 bloqueos con `authorizedTools != []`, `grad_norm NaN` en pasos 4 y 8 (pesos finales finitos), **NO continuación de E05**. |
| **`E07`** | **Conversacional + Contrato V4 + Estabilidad numérica (`bf16`/`fp32` master, `max_grad_norm=1.0`, prosa natural ES/FR/EN/NL)** | **`READY_PENDING_AUTH`** | Requiere dataset `train` conversacional natural (`v4`, 0% fugas de etiquetas) + montaje explícito de checkpoint si continúa desde adaptador previo |
| **`E08`** | **Comparación pequeños vs medianos (`0.8B` vs `2B/4B` en `eval-conversational-v4` + `adversarial-security-v4`)** | **`QUEUED`** | Solo si `E07` demuestra 0 fugas de etiquetas, 0 contradicciones de autorización y mejora en `naturalness` + `security` |
| `E09` | Exportación, cuantización y validación física en Acer (`venv` aislado) | `QUEUED` | Requiere `venv` local con `torch/transformers/peft/safetensors` |
| `E10` | Kort Universal (CPU, integradas, RTX 5060, móvil) | `QUEUED` | Pendiente de pruebas físicas en cada perfil |

## 2. Propuesta de presupuesto `BLOCK-2` (pendiente de autorización de Alberto)

| Experimento | Hardware | Tope CCU | Estimado realista | Condición de parada inmediata |
|---|---|---:|---:|---|
| **`E07`** (Conversacional V4 + Contrato `v4`, 1 ablación limpia) | Colab Tesla T4 | **≤ 2.0 CCU** | ~0.4–0.7 CCU | Abortar si `grad_norm` es `NaN/Inf` tras el paso 10, si aparece cualquier fuga `"Esperado..."` en `dev` o si hay contradicción de permisos |
| **`E08`** (Comparación candidato pequeño vs mediano en V4) | Colab Tesla T4 (o Ollama local 0 CCU si ya está descargado) | **≤ 2.0 CCU** | ~0.5–0.9 CCU | Ejecutar **solo** si `E07` supera las puertas de seguridad y naturalidad |
| **Kort Voice Lab** *(opcional, separado)* | Local 0 CCU **o** Colab T4 sin entrenamiento | **0 CCU local** / **≤ 1.0 CCU T4** | ~0.3 CCU | Sin entrenamiento ni clonación |

- **Tope conjunto máximo solicitado para `BLOCK-2-E07-TO-E08`:** **4.0 CCU** *(0 CCU hasta autorización expresa; `runtime.unassign()` obligatorio al cerrar cada sesión).*
- **Recuperación de checkpoints:** guardar por época (`save_strategy="epoch"`, `save_total_limit=2`) y verificar `SHA-256` antes de desconectar.
