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

## 2. Contrato de conexión con Grok Build (Kort Unified V5)

1. **Enrutamiento unificado:** `selectModelForTask` llama a `routeToTier` de `src/model-router.mjs` y añade presupuesto VRAM (`<= 8 GB`), `requireUnloadPrevious` (nunca cargar 4B y 8B a la vez en RTX 5060) y derivación determinista `tier: 0` para consultas fiscales/financieras.
2. **Hook no disruptivo en `src/conversation.mjs` (turno `chat` abierto):**
   - Antes de invocar `chat(messages)` en conversación abierta, llamar a `evaluateHybridTurn({ text, untrustedContext, memoryStore: memory, language })`.
   - Si `handledDeterministically === true`, devolver `hybrid.text` sin invocar al LLM (evita alucinaciones fiscales y bloquea inyecciones/escaladas de permisos).
   - Si `handledDeterministically === false`, pasar `hybrid.messages` (contexto estructurado con memoria vigente sin contradicciones obsoletas) al proveedor local activo.
3. **Contrato con Antigravity 02 (Kortia / WealthOs):**
   - Cuando `evaluateHybridTurn` devuelve `decision: "FINANCIAL_PRUDENCE_MISSING_DATA_OR_ENGINE"`, incluye `scenarioId`, `kortiaEngine` y `missingData[]`.
   - Kortia recibe únicamente los parámetros confirmados por el usuario y devuelve cálculo determinista (`127.0.0.1:4319`), que Kort explica sin re-calcular en el LLM.

## 3. Procedimiento de importación segura desde bundle Git

```powershell
git bundle verify C:\Users\Alberto\.gemini\antigravity\scratch\backups\kort-intelligence-lab-v5.bundle
git fetch C:\Users\Alberto\.gemini\antigravity\scratch\backups\kort-intelligence-lab-v5.bundle lab/kort-intelligence-v5:refs/heads/lab/kort-intelligence-v5
```
