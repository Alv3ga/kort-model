# Kort Data Foundry V1 — Auditoría Fase 0, Arquitectura de Aprendizaje y Auditoría Colab MCP

- **Responsable:** Antigravity 3 (`Kort Data Foundry`)
- **Repositorio:** `Alv3ga/kort-model` · **Rama aislada:** `lab/kort-data-foundry-v1` (base: `lab/kort-intelligence-v5` @ `35ff4cad6581573a76f0c8d0260d8a8a55ef807f`)
- **Fecha:** 20 de diciembre de 2026
- **Entorno verificado físicamente:** Acer Windows 11 · NVIDIA GeForce RTX 5060 Laptop GPU (`8151 MiB` VRAM total, `7035 MiB` libres en muestra, Driver `572.97`) · Node `v24.13.0` · Ollama `0.40.24` · Git `2.53.0.windows.2`

---

## 1. Inventario y Auditoría Fase 0 (Fuentes exactas recuperadas)

### 1.1 Qué existe, qué funciona y qué está verificado físicamente

| Componente | Fuente / SHA exacto | Estado verificado | Reutilización en Data Foundry |
|---|---|---|---|
| **Kort Intelligence Lab Fase 1** | `eabf075db4d141c1d668d2e0318757e3a2f5c55f` (en `kort-intelligence-lab-v5-fase2.bundle` y `fase3.bundle`) | Verificado físicamente en Acer RTX 5060 (`ablation-v5-2026-12-20T10-08-14-968Z.json`) y tests PASS | Reutilizado directamente (`model-registry.mjs`, `hybrid-reasoner.mjs`, `eval-suite.mjs`) |
| **Kort Intelligence Lab Fase 2** | `6d35552c497e92fc62b4aa9fd4f900b2443fd0ef` · Bundle `kort-intelligence-lab-v5-fase2.bundle` SHA-256 `52E1BBB9000E28693075EB8288EFE198B0FD059D8FBEAD5F75C8F8A049D5CA4D` | Verificado: banco `bank-v2` (60 dev + 40 held-out congelado SHA-256 `b2076f5c...`), consolidación reversible, habilidades, `proactivity-gate`, perfiles Universales y fix FTS5 `OR` | Reutilizado íntegro y protegido contra fugas (0% contaminación) |
| **Kort Intelligence Lab Fase 3** *(avance posterior detectado en Fase 0)* | `35ff4cad6581573a76f0c8d0260d8a8a55ef807f` · Bundle `kort-intelligence-lab-v5-fase3.bundle` SHA-256 `27196DB0587BC3DFC99EE3E442CE89F442D7B7113E50AB92CC8B104F21960C77` | Verificado: 12 habilidades con recuperación semántica (40/40 held-out), `document-intelligence.mjs` + OCR `gemma3:4b`, `ai-coordinator.mjs`, `subscription-optimizer.mjs`, `src/knowledge/kort-knowledge-library.mjs` | Reutilizado en Fase 2; 2 bugs reales detectados y endurecidos (`credentials.json` y dedup `ready_local`) |
| **Kort Unified V5 (PR #56 — Grok Build)** | `origin/cursor/kort-unified-v5-9735` @ `5872489300c90778793e4d685f33c44f2074de50` | Probado en CI (6/6 verde en `5872489`; V5 `6ae2941` validado físicamente en Acer 574/574; Ola 1/2 pendientes de revalidación física) | Respetado sin interferir; se aporta contrato de convergencia |
| **Kort Lab v1 (PR #42 / PR #49)** | `cursor/kort-lab-v1-hardening-scoring-8698` (`8d0c6d5`) y `cursor/kort-lab-eval-cualitativa-3ffe` (`4e5cbbad`) | Ejecución física Acer reportada en `#40` (36 escenarios + 19 cualitativos; 0% prudencia financiera en LLM crudo -> demostró necesidad de Nivel D) | Referencia histórica de regresión (`df-reg-03`) |
| **Founder Control (`Alv3ga/founder-control`)** | `main` @ `4e6f89b8049b91177c25dfc1b302a4c5585756cd` (leído vía `github-founder-ro` RO) | Operativo en CI (FOL, `CONTROL_CENTER.md`, `factory/knowledge/KNOWLEDGE_CAPABILITY_LEARNING_CONTRACT.md`, `HUMAN_JUDGMENT_AND_CROSS_CASE_LEARNING_V02.md`, `FOUNDER_IMPROVE_LOOP.json`, `MCP_INVENTORY.md`) | Principios y lecciones integrados en el dominio `founder_governance`; cero orquestadores paralelos |
| **Google Colab — Notebook previo** | Google Drive `Kort Lab 01 — Base sintética` (ID `1cUbS_6VbSYEpCOT0I73ZpbqSrvsfLiL3`, `2026-12-16T11:36:02Z`, 99.8 KB) | Ejecutado en Colab T4 con `Qwen/Qwen3.5-0.8B` FP16 sobre 6 casos sintéticos de abstención (`SIN_DATOS`) y cita de evidencia | Evolucionado a `lab/data-foundry/notebooks/kort-data-foundry-v1-pilot.ipynb` |
| **WealthOs / Kortia (`Alv3ga/WealthOs`)** | No accesible con el token actual de `github-founder-ro` (HTTP 404) | Motores y contrato `127.0.0.1:4319` (`/api/kort/invoice-impact`, `/api/kort/invoice-register`) referenciados desde PR #56 e `#24` (PR #130/#131 en CI) | Coordinación estricta vía contrato con Antigravity 2; cero reconstrucción de motores |

### 1.2 Duplicidades y hallazgos críticos detectados en Fase 0 y Fase 2

1. **Duplicidad real de Kort Knowledge (ALTA PRIORIDAD de convergencia):**
   - Grok Build (PR #56, commit `9734cf69`) implementó Kort Knowledge en `src/rag/knowledge-library.mjs` + `src/rag/context-package.mjs` + `src/rag/secret-exclusion.mjs`.
   - Antigravity 1 (Fase 3, commit `35ff4ca`) implementó Kort Knowledge en `src/knowledge/kort-knowledge-library.mjs`.
   - **Acción tomada por Data Foundry:** NO se crea una tercera implementación. Se documenta el contrato de convergencia en `docs/foundry/CONTRATOS_GROK_KORTIA_FOUNDER.md`.
2. **Fallo CRLF en Windows sobre `eval-bank-100.mjs`:**
   - Al hacer checkout con `core.autocrlf=true`, `verifyBankIntegrity()` fallaba con `BANK_INTEGRITY_FAILED` en `lab/kort-intelligence-v5`. Corregido mediante canonización BOM + CRLF→LF sin tocar `bank-v2-dev-60.json` ni `bank-v2-heldout-40.json`.
3. **Dos fallos reales descubiertos por la validación de Data Foundry (Fase 2) y endurecidos:**
   - `src/knowledge/kort-knowledge-library.mjs`: `isSensitiveExcludedPath("config/credentials.json")` devolvía `false`. Endurecido para bloquear `credentials.json` y `service-account*.json`.
   - `src/intelligence/ai-coordinator.mjs`: la deduplicación por `fingerprint` no incluía el estado `ready_local`, permitiendo encolar dos veces una misma tarea local. Corregido.
4. **Pendientes de autorización / acceso:**
   - Acceso de lectura a `Alv3ga/WealthOs` para auditar versiones exactas de motores fiscales con Antigravity 2.
   - Registro/activación de `googlecolab/colab-mcp` en la configuración MCP local de Antigravity.
   - Aprobación explícita de Alberto antes de ejecutar **Fase 4** (primer piloto QLoRA sobre `Qwen3.5-0.8B` / `2B`).

---

## 2. Arquitectura de Aprendizaje en 5 Niveles (A–E)

Principio rector medido experimentalmente: **no entrenar pesos cuando la memoria, las habilidades, los motores deterministas o la coordinación resuelvan el problema con mayor fiabilidad, menor coste y reversibilidad total.**

| Nivel | Mecanismo | Qué resuelve en Kort | Evidencia medida (Fase 2) |
|---|---|---|---|
| **Nivel A — Modelo** | QLoRA / LoRA (`Qwen3.5-0.8B` / `2B`), SFT sintético, DPO ligero | Tono conciso multilingüe, clasificación de intenciones, formato JSON de herramientas y abstención honesta en modelos compactos (1B–2B) para CPU 8 GB y Pixel 10 | 17 escenarios en Data Foundry V1 explícitamente reservados para comparación física antes/después (sin simular) |
| **Nivel B — Memoria** | `memory-store.mjs` (DPAPI/AES-256-GCM), `selectResolvedMemories`, `memory-consolidation.mjs` | Hechos personales, compromisos entre reinicios, cambios de preferencia, resolución temporal de contradicciones, consolidación 100% reversible | **5/5 PASS real** (reapertura desde disco cifrado + bloqueo mutación de `confirmed_fact` por modelo + rollback exacto) |
| **Nivel C — Habilidades** | `skill-library.mjs` (12 habilidades semánticas), `document-intelligence.mjs`, `proactivity-gate.mjs`, RAG FTS5 | Procedimientos verificados, análisis UOC/rúbricas/facturas/UE, citas con ruta y fecha, exclusión de secretos, silencio (`STAY_SILENT`/`DEFER`) | **28/28 PASS real** (incluye revocación inmediata FTS5, detección contradicciones v1/v2 y bloqueo auto-escalada) |
| **Nivel D — Motores** | `hybrid-reasoner.mjs` + puente loopback Kortia/WealthOs (`127.0.0.1:4319`) | Prudencia financiera, detección de datos ausentes, derivación a motores deterministas ES y abstención honesta en jurisdicciones no soportadas (`BE`, `FR`, `NL`, `INTL`) | **11/11 PASS real** (elevó prudencia de 0% en LLM crudo a 100% determinista sin inventar cifras) |
| **Nivel E — Coordinación** | `ai-coordinator.mjs`, `provider-router.mjs`, `subscription-optimizer.mjs`, `model-registry.mjs`, `universal-runtime-profile.mjs`, Founder/FOL | Enrutamiento local-first, deduplicación por fingerprint, prevención de solapamientos, presupuestos VRAM <= 8 GB, puerta fail-closed de cambio de modelo, optimización de suscripciones sin gasto automático | **16/16 PASS real** (incluye rechazo `REJECT_AND_ROLLBACK` ante pérdida de seguridad o alteración SHA de memoria) |

---

## 3. Auditoría Real de Google Colab MCP (Fase 3)

### 3.1 Estado real comprobado en el Acer
- **Servidores MCP activos actualmente en Antigravity (`C:\Users\Alberto\.gemini\antigravity\mcp\`):** únicamente `github-founder-ro`.
- **`googlecolab/colab-mcp`:** **NO está instalado ni registrado todavía** en Antigravity.
- **Integración previa verificada:** Google Drive contiene `Kort Lab 01 — Base sintética` (`1cUbS_6VbSYEpCOT0I73ZpbqSrvsfLiL3`), que ya validó ejecución en GPU **T4** con `Qwen/Qwen3.5-0.8B` (FP16).
- **Entorno Python/uv dentro del sandbox:** el acceso a `python.exe`/`uv` queda restringido en sandbox; fuera del sandbox en el Acer ya consta Python `3.13.14` (verificado en diagnóstico `#24`).

### 3.2 Configuración exacta para activar `googlecolab/colab-mcp` (requiere aprobación de Alberto)
Repositorio oficial: `https://github.com/googlecolab/colab-mcp`

1. Instalar `uv` en PowerShell del Acer (si no estuviera presente): `pip install uv`
2. Añadir en la configuración MCP local del cliente:
```json
{
  "mcpServers": {
    "colab-mcp": {
      "command": "uvx",
      "args": ["git+https://github.com/googlecolab/colab-mcp"],
      "timeout": 30000
    }
  }
}
```
3. Completar el inicio de sesión OAuth de Google Colab cuando el servidor lo solicite.
4. Ejecutar primero únicamente la **Celda 1** de `lab/data-foundry/notebooks/kort-data-foundry-v1-pilot.ipynb` (prueba mínima no destructiva `nvidia-smi` + `python --version`, coste 0).

### 3.3 Condiciones reales de cuenta, límites y persistencia
- **No se asume acceso ilimitado:** Google AI Pro / Colab Pro asigna unidades de cómputo variables según GPU (T4 consume mucho menos que L4/A100), con límites dinámicos de disponibilidad y desconexión por inactividad.
- **No persistencia de `/content`:** todo adaptador LoRA, manifiesto SHA-256 y métricas deben exportarse explícitamente antes de cerrar sesión.
- **Privacidad estricta:** a Colab **solo** se sube `lab/data-foundry/datasets/v1/exports/sft-train-dev-v1.jsonl` (100% sintético, 42 registros, 0% PII, 0% heldout, SHA-256 verificado). **Colab es laboratorio de entrenamiento, nunca dependencia del producto final.**

---

## 4. Inventario de Licencias y Estimación de Costes

| Activo / Modelo | Licencia | Comercial | LoRA / QLoRA | Destilación | Estado en Data Foundry |
|---|---|---|---|---|---|
| `Qwen/Qwen3.5-0.8B` y `Qwen/Qwen3.5-2B` | **Apache-2.0** | Sí | Sí | Sí | **Candidatos principales Piloto Fase 4** |
| `qwen3.5:4b` y `qwen3:8b` (Ollama local) | **Apache-2.0** | Sí | Sí | Sí | Runtime diario y teacher local autorizado |
| `gemma3:4b` (OCR local) | Gemma Terms of Use | Sí (con aviso) | Sí | Revisar términos | Solo OCR bajo demanda local |
| `llama3.2:latest` | Llama 3.2 Community | Sí (<700M MAU) | Solo derivados Llama | **No usar como teacher para Qwen** | Solo referencia CPU-only |
| Corpus `kort-data-foundry-v1` (77 escenarios) | `Synthetic-Internal-Kort-Foundry` | Propio | Sí (solo `train`+`dev`) | Sí | 100% sintético, 0% PII, derechos limpios |
| Estrategia futura independiente (§21) | Salamandra / Mistral / Multiverse / BSC | Auditar por modelo | Pendiente | Pendiente | Línea abierta; **sin contactar entidades** |

### Estimación de costes y recursos para Fase 4 (NO ejecutada)
- **Opción A (Recomendada — Local en Acer RTX 5060 8 GB VRAM):**
  - Modelo: `Qwen/Qwen3.5-0.8B` (QLoRA 4-bit NF4, `r=8`, 3 épocas sobre 42 ejemplos sintéticos + ampliación a ~120 ejemplos tras aprobación).
  - Recursos: ~3,2–4,5 GB VRAM (deteniendo temporalmente Ollama para liberar 7+ GB VRAM).
  - Duración estimada: **5–12 minutos**.
  - Coste monetario adicional: **0,00 EUR**.
- **Opción B (Google Colab T4 vía Colab MCP tras activación):**
  - Recursos: 1 GPU T4 (16 GB VRAM).
  - Duración estimada: **6–15 minutos** (~0,3–0,6 unidades de cómputo si usa cuota Pro, o 0 EUR en tier gratuito T4 sujeto a disponibilidad).
  - Coste monetario adicional: **0,00 EUR** (no comprar unidades ni activar APIs de pago).

---

## 5. Puerta de Autorización para Fase 4 y Hoja de Ruta

- **Fase 0** *(Auditoría, aislamiento, recuperación y coordinación)*: **COMPLETADA**.
- **Fase 1** *(Infraestructura Data Foundry V1 y primer corpus sintético de 77 escenarios en 7 dominios y 6 splits)*: **COMPLETADA**.
- **Fase 2** *(Validación real de habilidades, memoria, motores y coordinación — 60/60 PASS + 60/60 dev + 40/40 held-out)*: **COMPLETADA**.
- **Fase 3** *(Auditoría real Colab MCP + notebook reproducible con puerta `RUN_AUTHORIZED_PILOT=False`)*: **COMPLETADA (pendiente registro local de `colab-mcp` por Alberto para prueba viva)**.
- **Fase 4** *(Primer entrenamiento experimental QLoRA sobre `Qwen3.5-0.8B` / `2B`)*: **DETENIDA EN PUERTA DE APROBACIÓN HUMANA**. Requiere confirmación explícita de Alberto indicando si prefiere **Opción A (Acer RTX 5060 local, 0 EUR)** u **Opción B (Colab T4 tras registrar `colab-mcp`)**.
- **Fase 5** *(Comparación física antes/después en Acer: A Base vs B Memoria vs C Híbrido vs D LoRA vs E LoRA+Híbrido sobre `heldout.jsonl` + `bank-v2-heldout-40.json` + revisión humana ciega)*: Pendiente de Fase 4.
- **Fase 6** *(Propuesta de integración a Kort Unified / Grok Build solo si `evaluateModelSwap` devuelve `APPROVE_SWAP` con 0% regresión y 100% invariancia de memoria)*: Pendiente de Fase 5.
