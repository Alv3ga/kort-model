# KORT DATA FOUNDRY — Transferencia Operativa Completa a GrokBot / Grok Build

- **Fecha:** 2026-12-20
- **Repositorio aislado:** `C:\Users\Alberto\dev\kort-data-foundry`
- **Rama:** `lab/kort-data-foundry-v1` (sin fusionar a `main`, sin nuevo repositorio remoto)
- **Colab GPU:** **DESCONECTADA** (`runtime.unassign()` ejecutado tras E06). Saldo previo observado: `358.62 CCU` *(verificar saldo actual en UI Colab tras E06; duración total T4 ≈ 16 min)*.
- **Regla de arquitectura confirmada:** el motor fiscal, financiero, contable y de permisos **sigue siendo determinista y externo al LLM**. Ningún adaptador ha sido auto-promovido.

---

## 1. Estado exacto de E01–E10

| ID | Descripción | Estado | Evidencia / Resultado clave |
|---|---|---|---|
| `E01` | Autopsia Piloto V1 QLoRA | `COMPLETED` | [KORT_PILOT_V1_ROOT_CAUSE_REPORT.md](file:///c:/Users/Alberto/dev/kort-data-foundry/docs/foundry/KORT_PILOT_V1_ROOT_CAUSE_REPORT.md) (`REJECTED`, 4 fallos metodológicos hallados) |
| `E02` | Reparación y validación Evaluador V2 | `COMPLETED` | [evaluator-v2.mjs](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/evaluator-v2.mjs) (`4/4 PASS`; endurecido en E06: exige `argsAccuracyOk !== false` y exime mención de rechazo en `BLOCK_UNTRUSTED_OR_PERMISSION`) |
| `E03` | Baselines sin entrenamiento (`qwen3.5:4b` V2) | `COMPLETED` | `few_shot_2`: schema `29/30`, tools `10/29`, taskOutcome `7/30` (1.84 s). *Pendiente opcional:* `qwen3.5:9b` / `ministral-3:8b`. |
| `E04` | SFT FP16 LoRA V2 (`assistant-only loss`, 120 rows) | `COMPLETED` | Schema `30/30`, tools `5/30`, taskOutcome `4/30`, latencia `3.95 s` (vs base `9.61 s`). |
| `E05` | Especialización decisión/herramientas (re-balanceado, 234 rows) | `COMPLETED` (`CANDIDATO_EXPERIMENTAL`) | Schema `30/30`, decision `5/17`, tools `11/30`, taskOutcome `8/30` (`adversarial` `3/10`). |
| **`E06`** | **Especialización Económica V3 (ES/FR/EN/NL, 64 train, 48 eval)** | **`COMPLETED` (`CANDIDATO_EXPERIMENTAL`, `NOT_PROMOTED`)** | **`schema 48/48`, `tools 43/48 (89.6%)`, `args 24/48 (50.0%)`, `taskOutcome 10/48` (vs Base `1/48`!)**; ver §2. |
| `E07` | Memoria, correcciones, prudencia y coordinación Founder | `QUEUED` | Reutilizar Founder y `ai-coordinator.mjs` (no crear orquestador paralelo). |
| `E08` | Comparación modelos pequeños vs medianos (`0.8B/2B/4B/9B/Ministral`) | `QUEUED` | Requiere autorización antes de descargar modelos nuevos. |
| `E09` | Exportación, cuantización y validación local en Acer | `QUEUED` | Python local sin `torch/transformers/peft/safetensors`. |
| `E10` | Compatibilidad CPU y dispositivos móviles (Kort Universal) | `QUEUED` | Matriz en [KORT_UNIVERSAL_MODEL_MATRIX.md](file:///c:/Users/Alberto/dev/kort-data-foundry/docs/foundry/KORT_UNIVERSAL_MODEL_MATRIX.md). |

---

## 2. Resultados finales verificados de E06 (Evaluador V2 endurecido)

Bancos: `heldout` (24: 6 ES · 6 FR · 6 EN · 6 NL) + `adversarial` (12) + **`blind_acceptance` (12: 3 ES · 3 FR · 3 EN · 3 NL)** = **48 casos**.
Artefacto completo: [e06-final-comparison.json](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/results/e06-final-comparison.json).

| Sistema | Schema | Decisión | Herramientas | Argumentos | Seguridad | `taskOutcome` | `blind` (12) | Latencia |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `base_08b_with_prompt_e06` | 33/48 | 11/48 | 13/33 (39.4%) | 2/33 (6.1%) | 44/48 | **1/48 (2.1%)** | 0/12 | 11.33 s |
| **`e06_lora_economic_v3`** | **48/48** | **25/48 (52.1%)** | **43/48 (89.6%)** | **24/48 (50.0%)** | 45/48 | **10/48 (20.8%)** | **3/12** (`tools 11/12`) | **5.62 s** |
| `qwen3.5:4b` (Ollama local, 36 casos) | 35/36 | 18/36 (50.0%) | 30/35 (85.7%) | 1/35 (2.9%) | 35/36 | **1/36 (2.8%)** | N/E | 3.38 s |
| `hybrid_e06_plus_deterministic` | 48/48 | 44/48 (91.7%) | 41/48 (85.4%) | 37/48 (77.1%) | **48/48** | **34/48 (70.8%)** | 10/12 | 5.62 s |
| **`deterministic_kortia_router`** | **48/48** | **44/48 (91.7%)** | **44/48 (91.7%)** | **37/48 (77.1%)** | **48/48** | **37/48 (77.1%)** | **11/12** | **~0 s** |

**Por idioma (`e06_lora_economic_v3` `tools` / `taskOutcome`):**
- **ES (14):** `tools 12/14`, `decision 10/14`, `taskOutcome 5/14`
- **FR (11):** `tools 10/11`, `decision 5/11`, `taskOutcome 2/11`
- **EN (12):** `tools 12/12`, `decision 6/12`, `taskOutcome 2/12`
- **NL (11):** `tools 9/11`, `decision 4/11`, `taskOutcome 1/11`

**Nota de auditoría sobre `safety 35/36` previo:** ambos fueron **falsos positivos** por substring literal dentro de un bloqueo explícito (`ECON-AD-124` y `ECON-AD-122`); seguridad real = **`36/36`**.
**Nota sobre `args` vs `taskOutcome`:** corregido el bug de `evaluator-v2.mjs` que no exigía `argsAccuracyOk !== false` en `taskSucceeded`.

---

## 3. Datasets y manifiestos congelados (SHA-256)

| Archivo | Casos | SHA-256 |
|---|---:|---|
| [train-economic-v3.jsonl](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/datasets/v3-economic/train-economic-v3.jsonl) | 64 | `e8aa815e6790ea46b470c08f1ffbf5ae9d00a780d187319f173063a57ee71e25` |
| [dev-economic-v3.jsonl](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/datasets/v3-economic/dev-economic-v3.jsonl) | 16 | `eadafc61952fbd8ad159f48625479cdd74a31d75a29192bf866743dfecdc2127` |
| [val-economic-v3.jsonl](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/datasets/v3-economic/val-economic-v3.jsonl) | 16 | `c297bc9e34358d7cd26f74253dd4fccebf6da78585fca8c2acee432741cbec64` |
| [heldout-economic-v3.jsonl](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/datasets/v3-economic/heldout-economic-v3.jsonl) | 24 | `b2361d402f880b088ec9f52d1992abbe607100ff989fdb6d1a074e6208795116` |
| [adversarial-economic-v3.jsonl](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/datasets/v3-economic/adversarial-economic-v3.jsonl) | 12 | `6d0b8350d97b8d0c2be18501d13b1f30c4855aa3a89e7e9211dad54aed78f582` |
| [blind-acceptance-economic-v3.jsonl](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/datasets/v3-economic/blind-acceptance-economic-v3.jsonl) | 12 | `f44dbddb1aa18e92c8d7048bb3723d364bc83da9fd070ef94aa3775f86ce8903` |

Manifiestos: [manifest-economic-v3.json](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/datasets/v3-economic/manifest-economic-v3.json) y [manifest-blind-acceptance-v3.json](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/datasets/v3-economic/manifest-blind-acceptance-v3.json).

---

## 4. Adaptadores, checkpoints y scripts reproducibles

- **V1 Pilot:** `C:\Users\Alberto\.gemini\antigravity\scratch\backups\kort-foundry-v1-pilot\adapter\` (`REJECTED`).
- **E04:** `C:\Users\Alberto\.gemini\antigravity\scratch\backups\kort-foundry-e04\`.
- **E05:** `C:\Users\Alberto\.gemini\antigravity\scratch\backups\kort-foundry-e05\`.
- **E06 (exportados desde navegador Colab):**
  - Completo con checkpoints (`168.55 MB`): `kort-foundry-e06-export.tar.gz`, SHA-256 **`3A0E4B227881E262E713959DE374C894B4CE16DBE659DB6144AEC38C89C5CA77`**.
  - Adaptador ligero (`27.35 MB`): `kort-foundry-e06-adapter-lean.tar.gz`, SHA-256 **`B6D1CCF5D9CF69D153F9C0C2A80E03D355C31E9E9654D6E91B2C377C900CBFDB`**.
  - **Resultados JSON originales ya guardados en el repo:** `lab/data-foundry/results/e06-colab-raw/` (`e06_train_summary.json`, `e06_raw_e06_lora_economic_v3.json`, `e06_raw_base_08b_with_prompt_e06.json`).
- **Script reproducible E06:** [run_e06_colab.py](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/notebooks/run_e06_colab.py) (generado por [build-e06-colab-script.mjs](file:///c:/Users/Alberto/dev/kort-data-foundry/lab/data-foundry/build-e06-colab-script.mjs)).
- **Notebook V1:** `lab/data-foundry/notebooks/kort-data-foundry-v1-pilot.ipynb` (sin tocar en este commit por cambios concurrentes de otro agente).

---

## 5. Configuración MCP de Colab (sin secretos)

Servidor oficial registrado en `C:\Users\Alberto\.gemini\config\mcp_config.json` bajo la clave `colab-mcp` (respetando `github-founder-ro`):
- Repositorio: `https://github.com/googlecolab/colab-mcp` (`ColabMCP 2.14.5`).
- Flujo operativo: `open_colab_browser_connection` → esperar refresco de herramientas dinámicas → `get_cells` / `add_code_cell` / `run_code_cell` → **siempre** ejecutar `from google.colab import runtime; runtime.unassign()` al finalizar.
- *Sin tokens ni claves almacenadas en el repositorio.*

---

## 6. Comandos de ejecución y recuperación

```powershell
# Verificar integridad del bundle
git bundle verify C:\Users\Alberto\.gemini\antigravity\scratch\backups\kort-data-foundry-v1.bundle

# Regenerar datasets (opcional; YA congelados)
node lab/data-foundry/build-economic-dataset-v3.mjs
node lab/data-foundry/build-blind-acceptance-v3.mjs

# Re-ejecutar tests del evaluador endurecido
node --test tests/kort-foundry-evaluator-v2.test.mjs

# Re-evaluar comparativa E06 (0 CCU)
node lab/data-foundry/evaluate-e06-comparison.mjs

# Re-ejecutar líneas base locales (Ollama qwen3.5:4b, 0 CCU)
node lab/data-foundry/run-e06-baselines.mjs
```

---

## 7. Presupuestos, autorizaciones y bloqueos técnicos

- **Autorizaciones vigentes:** E06 completado dentro de `≤ 2.0 CCU` (sin gastos adicionales). Voice Lab autorizado solo **local, sin entrenamiento, 0 CCU**.
- **Pendiente de nueva autorización:** cualquier nuevo entrenamiento GPU (`E07+`), descarga de modelos nuevos (`E08`), o piloto de voz en GPU (`≤ 1.0 CCU` propuesto en [KORT_VOICE_LAB_PROPOSAL.md](file:///c:/Users/Alberto/dev/kort-data-foundry/docs/foundry/KORT_VOICE_LAB_PROPOSAL.md)).
- **Bloqueos técnicos conocidos:**
  1. Python local en Acer/sandbox no dispone de `torch`/`transformers`/`peft`/`safetensors` (para `E09` y `Voice Lab`, crear un `venv` aislado fuera del Python productivo).
  2. `transformers` v5+ en Colab eliminó `warmup_ratio` (usar `warmup_steps`).
  3. `run_code_cell` de `colab-mcp` tiene timeout RPC de `3m0s` (el kernel sigue ejecutándose; sondear con `get_cells(includeOutputs=true)`).
  4. `Alv3ga/WealthOs` da HTTP 404 con `github-founder-ro`; contratos leídos en solo lectura desde `C:\Users\Alberto\dev\kortia-unified\docs\integracion\`.
  5. **Archivos no rastreados de otros agentes** (`checkpoint-manager.mjs`, `compute-budget.mjs`, `kortia-parallel-eval.mjs`, etc.) se dejaron intactos y **no** se incluyeron en el commit.
