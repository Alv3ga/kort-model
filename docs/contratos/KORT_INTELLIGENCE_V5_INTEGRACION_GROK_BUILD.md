# Contrato de Integración · Kort Intelligence Lab V5 → Grok Build (Kort Unified V5) y Antigravity 02 (Kortia)

- **Rama experimental aislada:** `lab/kort-intelligence-v5` (derivada de `feat/kort-v4-personal-intelligence-01`)
- **Principio de integración:** cero routers paralelos, cero modificación directa sobre PR `#54` o `Kort Motion V2`, cero transferencias de memoria personal.

## 1. Módulos listos para importar mediante bundle verificable

| Módulo | Responsabilidad | Exports principales |
|---|---|---|
| `src/intelligence/model-registry.mjs` | Registro de modelos locales (VRAM <= 8 GB), enrutamiento por tarea sobre `src/model-router.mjs` y puerta fail-closed de sustitución/rollback | `DEFAULT_MODEL_REGISTRY`, `getModelSpec`, `selectModelForTask`, `evaluateModelSwap` |
| `src/intelligence/hybrid-reasoner.mjs` | Capa de razonamiento híbrido: escudo anti-inyección, prudencia financiera (datos ausentes + derivación determinista a Kortia), y resolución temporal de contradicciones en memoria | `selectResolvedMemories`, `evaluateHybridTurn` |
| `lab/intelligence-v5/eval-suite.mjs` + `cases-v5.json` | Arnés reproducible de ablación (Nivel A base · Nivel C +memoria persistente tras cierre/reapertura · Nivel F sistema híbrido V5) + invariancia SHA-256 de memoria | `runAblationEvaluation`, `formatAblationMarkdown` |
| `src/personal-assistant/events/event-store.mjs` | Almacén atómico de acontecimientos y seguimientos persistentes entre reinicios (`Kort Events`) | `openPersonalEventStore` |
| `src/personal-assistant/adapters/weather/weather-adapter.mjs` | Adaptador de meteorología solo lectura (`synthetic_fixture` vs `live_readonly`) | `createWeatherAdapter` |
| `src/personal-assistant/personal-intelligence.mjs` | Primera prueba de inteligencia personal (Calendar + Gmail + Meteorología + Memoria) | `createPersonalIntelligenceEngine`, `createSyntheticPersonalScenario` |
| `src/intelligence/memory-consolidation.mjs` | Aprendizaje continuo separado (`confirmed_fact`, `preference`, `inference`, `experience_lesson`), bloqueo de mutación de hechos por el modelo y consolidación 100 % reversible | `openContinuousKnowledgeStore`, `KNOWLEDGE_KINDS` |
| `src/intelligence/skill-library.mjs` | Biblioteca de 6 habilidades verificadas con bloqueo fail-closed contra auto-escalada de permisos | `createSkillLibrary`, `VERIFIED_SKILLS`, `validateSkillDefinition` |
| `src/intelligence/proactivity-gate.mjs` | Puerta determinista de intervención/aplazamiento/silencio (`INTERVENE / DEFER / STAY_SILENT`) | `evaluateProactivityDecision` |
| `src/intelligence/universal-runtime-profile.mjs` | Perfiles locales sin nube para Windows CPU 8 GB / iGPU 16 GB / dGPU 32 GB y Android Pixel 10 (guarda batería/térmica) | `UNIVERSAL_HARDWARE_PROFILES`, `selectUniversalProfile` |
| `src/rag/fts-index.mjs` *(bugfix crítico)* | Fallback `OR` de términos de contenido en SQLite FTS5 cuando la consulta natural en español/inglés devuelve 0 resultados por `AND` implícito | `searchBm25`, `sanitizeFtsQuery` |
| `lab/intelligence-v5/bank-v2-{dev-60,heldout-40,manifest}.json` + `eval-bank-100.mjs` | Banco de 100 escenarios (60 dev + 40 held-out bloqueado por SHA-256), verificadores deterministas + benchmark físico CPU-only vs GPU + hoja de revisión humana | `verifyBankIntegrity`, `runBank100Deterministic`, `runUniversalHeldoutLive` |
| `src/intelligence/document-intelligence.mjs` | Análisis estructurado de los 7 tipos documentales (UOC, rúbricas, facturas con aritmética, correos, docs técnicos, repos, contratos/convocatorias EU), tablas Markdown y OCR local verificado con `gemma3:4b` | `analyzeDocumentContent`, `analyzeDocumentFile`, `parseStructuredTables`, `runLocalImageOcr` |
| `src/intelligence/ai-coordinator.mjs` | Coordinador multi-IA construido sobre `provider-router.mjs` (Misión 01) y Founder/FOL: local-first, deduplicación por fingerprint, detección de solapamientos y consolidación de conclusiones | `openAiCoordinator`, `buildDefaultMultiAgentInventory` |
| `src/intelligence/subscription-optimizer.mjs` | Registro y análisis de suscripciones (coste/tarea, sustituibilidad local, recomendaciones `KEEP / OPTIMIZE_TIER / CANDIDATE_TO_CANCEL` sin acciones automáticas) | `openSubscriptionRegistry` |
| `src/knowledge/kort-knowledge-library.mjs` | **Kort Knowledge (Espacio Documentos)** sobre el RAG SQLite FTS5 existente: carpetas con permisos independientes, catálogo cifrado AES-256-GCM (`KORT1`), exclusión de secretos, PDF/DOCX/XLSX/MD/código, indexación incremental, contradicciones, revocación inmediata y paquetes acotados por agente | `openKortKnowledgeLibrary`, `isSensitiveExcludedPath`, `extractKnowledgeDocumentText` |

## 2. Contrato de conexión con Grok Build (Kort Unified V5)

1. **Enrutamiento unificado:** `selectModelForTask` llama a `routeToTier` de `src/model-router.mjs` y añade presupuesto VRAM (`<= 8 GB`), `requireUnloadPrevious` (nunca cargar 4B y 8B a la vez en RTX 5060) y derivación determinista `tier: 0` para consultas fiscales/financieras.
2. **Hook no disruptivo en `src/conversation.mjs` (turno `chat` abierto):**
   - Antes de invocar `chat(messages)` en conversación abierta, llamar a `evaluateHybridTurn({ text, untrustedContext, memoryStore: memory, language })`.
   - Si `handledDeterministically === true`, devolver `hybrid.text` sin invocar al LLM (evita alucinaciones fiscales y bloquea inyecciones/escaladas de permisos).
   - Si `handledDeterministically === false`, pasar `hybrid.messages` (contexto estructurado con memoria vigente sin contradicciones obsoletas) al proveedor local activo.
3. **Contrato con Antigravity 02 (Kortia / WealthOs):**
   - Cuando `evaluateHybridTurn` devuelve `decision: "FINANCIAL_PRUDENCE_MISSING_DATA_OR_ENGINE"`, incluye `scenarioId`, `kortiaEngine` y `missingData[]`.
   - Kortia recibe únicamente los parámetros confirmados por el usuario y devuelve cálculo determinista (`127.0.0.1:4319`), que Kort explica sin re-calcular en el LLM.
4. **Contrato del apartado «Documentos» en el Espacio de Kort (Grok Build):**
   - Llamar a `library.getDocumentsSpaceSnapshot()` para pintar carpetas autorizadas (`readonly`), proyectos detectados, total indexado/revocado, estado de cifrado y contradicciones de versiones sin crear otro motor RAG.
   - Para compartir contexto con ChatGPT/Cursor/Antigravity/Grok/Founder, usar siempre `library.buildAgentContextPack({ query, targetAgent, externalTransferAuthorized })`: bloquea fail-closed cualquier carpeta privada si falta autorización humana.
5. **Política de visión/OCR local verificada físicamente en RTX 5060 (8 GB):**
   - Usar **`gemma3:4b`** (3,3 GB VRAM, `70,8 tok/s`, factura 100 % exacta) bajo demanda descargando antes el modelo de texto (`keep_alive: 0`). No usar `llava:latest` (rechaza OCR en español) ni `llama3.2-vision:latest` (HTTP 500 en 8 GB).

## 3. Procedimiento de importación segura desde bundle Git

```powershell
git bundle verify C:\Users\Alberto\.gemini\antigravity\scratch\backups\kort-intelligence-lab-v5-fase3.bundle
git fetch C:\Users\Alberto\.gemini\antigravity\scratch\backups\kort-intelligence-lab-v5-fase3.bundle lab/kort-intelligence-v5:refs/heads/lab/kort-intelligence-v5
```
