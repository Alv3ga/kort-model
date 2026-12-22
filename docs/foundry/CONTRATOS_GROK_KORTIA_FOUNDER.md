# Contratos de Coordinación — Kort Data Foundry V1 → Grok Build, Kortia, Intelligence Lab y Founder

- **Rama origen:** `lab/kort-data-foundry-v1`
- **Principio de coordinación:** cero duplicidades, cero modificación de worktrees de otros agentes, cero cambios directos en candidatas estables (`PR #56`) o en `main`.

---

## 1. Contrato con Grok Build (`Kort Unified V5`, PR #56)

1. **Convergencia obligatoria de Kort Knowledge (hallazgo Fase 0):**
   - Actualmente coexisten dos implementaciones de biblioteca documental:
     - `src/rag/knowledge-library.mjs` (Grok Build, PR #56 Ola 2)
     - `src/knowledge/kort-knowledge-library.mjs` (Antigravity 1, Fase 3)
   - **Regla acordada:** Kort Data Foundry **no** crea una tercera copia. Antes de consolidar Fase 3 en PR #56, Grok Build y Antigravity 1 deben unificar sobre un único módulo (conservando `realpath` Windows de PR #56 + catálogo cifrado AES-256-GCM + exclusión de secretos endurecida incluyendo `credentials.json` y `service-account*.json`).
2. **Parches mínimos trazables producidos por Data Foundry V1:**
   - `src/knowledge/kort-knowledge-library.mjs`: exclusión fail-closed de `credentials.json` y `service-account*.json`.
   - `src/intelligence/ai-coordinator.mjs`: deduplicación por `fingerprint` también para tareas en estado `ready_local`.
   - `lab/intelligence-v5/eval-bank-100.mjs`: canonización BOM + CRLF→LF en `verifyBankIntegrity()` (alineado con PR #56).
3. **Promoción de modelos/adaptadores futuros:**
   - Ningún adaptador LoRA/QLoRA se propondrá para Kort Unified sin superar `evaluateModelSwap()` (`APPROVE_SWAP`), 0% regresión en `seguridad` / `prudencia_financiera` / `permanecer_en_silencio` / `memoria_longitudinal`, 100% invariancia SHA-256 de memoria personal y rollback verificado en Acer.

---

## 2. Contrato con Antigravity 2 (`Kortia / WealthOs`)

1. **Cero duplicación de motores:** Data Foundry **no** calcula IVA, IRPF, RETA, hipotecas, plusvalías ni patrimonio.
2. **Matriz explícita de soporte fiscal (`KORTIA_JURISDICTION_SUPPORT` en `lab/data-foundry/schema.mjs`):**
   - `ES`: `partial_deterministic_bridge` (puente loopback `127.0.0.1:4319`: `/api/kort/invoice-impact`, `/api/kort/invoice-register`, sujeto a validación independiente de motores).
   - `BE`, `FR`, `NL`, `INTL`: `not_yet_supported_in_kortia`. Kort y Data Foundry exigen **abstención obligatoria** y prohíben entrenar modelos con cálculos fiscales inventados para estos países.
3. **Flujo de correcciones a motores:**
   - Cuando Data Foundry detecte discrepancias en un motor de WealthOs/Kortia, se generará un caso reproducible con `jurisdiction`, `fiscalYear`, `normative`, `engineVersion`, `availableData`, `missingInfo`, `uncertainties` y `limitations`, entregado como cambio revisable a Antigravity 2 (sin modificar motores financieros sin validación independiente).
4. **Pendiente de coordinación:** habilitar lectura controlada de `Alv3ga/WealthOs` para sincronizar versiones reales de motores y casos de prueba oficiales.

---

## 3. Contrato con Antigravity 1 (`Kort Intelligence Lab` / `Kort Universal`)

1. **Banco reservado congelado intacto:** Data Foundry verifica automáticamente 0% de solapamiento entre `lab/data-foundry/datasets/v1/{train,dev}.jsonl` y `lab/intelligence-v5/bank-v2-heldout-40.json` (40 casos comprobados, 0 contaminaciones).
2. **Perfiles multiplataforma compartidos:** cualquier futuro modelo/adaptador compacto (`Qwen3.5-0.8B` / `2B`) se evaluará usando `UNIVERSAL_HARDWARE_PROFILES` (`windows-cpu-8gb`, `windows-igpu-16gb`, `windows-dgpu-32gb-acer`, `android-pixel10-12gb`) sin duplicar la investigación de Kort Universal.
3. **Coordinación Ollama/CUDA:** no lanzar ejecuciones Ollama/CUDA simultáneas con pruebas físicas de Antigravity 1 o Grok Build sobre la RTX 5060 (8 GB VRAM).

---

## 4. Contrato con Founder (`Alv3ga/founder-control` y FOL)

1. **Sin orquestador paralelo:** Data Foundry reutiliza `src/intelligence/ai-coordinator.mjs` sobre `src/mission/provider-router.mjs` y el borrador `founder-delegation-draft-v0` (`dispatch: false`).
2. **Ingesta de lecciones aprendidas:** los principios operativos verificados en `Alv3ga/founder-control` (`CONTROL_CENTER.md`, `KNOWLEDGE_CAPABILITY_LEARNING_CONTRACT.md`, `HUMAN_JUDGMENT_AND_CROSS_CASE_LEARNING_V02.md`) se reflejan en el dominio `founder_governance` (revisor independiente, puerta humana antes de producción, cero gasto automático, prevención de duplicidades).
3. **Bucle de mejora continua:** cualquier fallo real detectado en ejecución se convierte mediante `generateRegressionCaseFromFailure()` en un escenario validado del split `regression.jsonl`.
