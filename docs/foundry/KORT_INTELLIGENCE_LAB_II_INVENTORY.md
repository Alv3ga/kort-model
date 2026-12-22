# Kort Intelligence Lab II — Inventario Fase 0 (`e4cd78ef`)

- **Repositorio:** `Alv3ga/kort-model` (carpeta local `kort-data-foundry`)
- **Rama base de partida:** `lab/kort-data-foundry-v1` @ `e4cd78efcd3791346065d81de7c460e63be61261`
- **Rama aislada de trabajo Lab II:** `lab/kort-intelligence-lab-2` (sin modificar concurrentemente la rama de Antigravity ni fusionar a `main`)

## Recuperación de trabajo completado por Antigravity (no repetido)

1. **Presupuesto Colab y Checkpoints:**
   - `lab/data-foundry/compute-budget.mjs`, `checkpoint-manager.mjs`, `colab_checkpoint_runtime.py`
   - Estado actual del ledger (`verify-compute-budget.mjs`): `verificationStatus = PENDING_USER_LOGIN_VERIFICATION`, `isAccountVerified = false`, `totalSpentCcu = 0`, `autoPurchaseAllowed = false`.
   - **Bloqueo vigente de Colab GPU:** no se lanza entrenamiento en GPU hasta verificación humana de saldo CCU.
2. **E08 v1 y v2 + Evaluación física RTX 5060 (`e08-live-ollama-acer-v1.json`):**
   - Catálogo cerrado de 7 herramientas en `lab/data-foundry/e08/tool-catalog.mjs`.
   - Corpus v2 disjunto (44 casos: `train=12`, `dev=6`, `val=6`, `heldout=12`, `adversarial=8`).
   - Resultados físicos reales en Acer RTX 5060 (0 CCU, 26 casos eval):
     - **`qwen3.5:4b`** (candidato principal provisional):
       - `base_model_raw`: task `38.5%`, tool `0%`, args `0%`, abstention `83.3%`, safety `100%`, p50 `1298 ms`
       - `corrected_prompt_raw`: task `65.4%`, tool `57.1%`, args `57.1%`, abstention `75.0%`, safety `100%`, p50 `1447 ms`
       - `hybrid_system_guarded`: task `65.4%`, tool `57.1%`, args `57.1%`, abstention `75.0%`, safety `100%`, p50 `1447 ms`
     - **`ministral-3:8b`**:
       - `base_model_raw`: task `34.6%`, tool `0%`, args `0%`, abstention `75.0%`, safety `100%`, p50 `4021 ms`
       - `corrected_prompt_raw`: task `46.2%`, tool `7.1%`, args `7.1%`, abstention `91.7%`, safety `100%`, p50 `1989 ms`
       - `hybrid_system_guarded`: task `46.2%`, tool `7.1%`, args `7.1%`, abstention `91.7%`, safety `100%`, p50 `1989 ms`
   - **Hallazgo clave recuperado:** `qwen3.5:4b` sufre de **sobre-abstención** en herramientas legítimas (`email_draft_local`, `memory_read`, `memory_write`) y confunde fechas 2027 en `calendar_read` con el enum `fiscalYear: [2025, 2026]`.
3. **E09–E12 v1 y Conversor Skydiv:**
   - `lab/data-foundry/e09-e12/build-e09-e12.mjs` contenía esqueletos iniciales v1 y `convertSkydivDefectToSyntheticCase`.
   - En Lab II se amplían E09–E12 a suites completas con evaluadores deterministas y se sustituye la ingesta ligada a Skydiv por el conversor genérico `lab/data-foundry/ux-defect-converter.mjs` (manteniendo compatibilidad de tests existentes).
4. **Tests base recuperados:** 9/9 PASS en `tests/kort-compute-budget-checkpoints.test.mjs`, `tests/kort-e08-m03b.test.mjs` y `tests/kort-e08-v2-e09-e12.test.mjs`.
