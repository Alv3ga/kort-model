# LL20 · Specialist Intelligence Factory

Contrato del piloto **LL20** sobre la pila Life Lab (`feat/ll04-dynamic-model-registry-router`). Define el catálogo de especialistas, la puerta de entrenamiento guiada por carencias, la factoría determinista de datasets sintéticos y el control independiente de Founder.

**Ajuste Founder — Fase de consolidación, 21 dic 2026:** solo dos especialidades activas. Los otros seis dominios quedan en hoja de ruta.

**No mergear a `main`.** Este piloto **no lanza GPU**, **no entrena** especialistas en este PR y **no promociona** ningún motor.

## 1. Mandato

- Especialidades activas iniciales:
  1. `compact_multilingual_tool_calling` — tool-calling compacto multilingüe ES/EN/FR/NL.
  2. `multilingual_document_extraction` — extracción documental ES/BE/FR/NL.
- Dominios en `status: "roadmap_deferred"` (sin datasets pesados): `memory`, `planning`, `tax`, `finance`, `proactivity`, `governed_desktop_control`.
- Priorizar solo huecos con **evidencia de benchmark verificada** frente a `deterministic_engine`, `base_full_prompt` y `rag`.
- Separación anti-contaminación estricta `train` / `val` / `blind_candidate` por **hogar sintético completo** y **trayectoria**.
- Datos **100 % sintéticos** (`SYNTHETIC_LIFE_LAB`), **0 PII**, **0 secretos**, **0 saldos CCU reales**.
- Founder conserva el control independiente de promoción: `founder_gate: REQUIRED`.
- Máximo **1–2 pilotos concurrentes**. Queda prohibido entrenar los 8 dominios simultáneamente.
- Splits ciegos sellados intactos: no se abren, no se leen y no se escriben.

## 2. Invariante duro de fiscalidad y finanzas

Los modelos generativos **solo** se autorizan para:

- `classification`
- `extraction`
- `explanation`

Todos los cálculos permanecen en motores deterministas verificables (`kortia-fiscal-accounting-oracle`, `createFinanceBrief`). El LLM **no** es fuente numérica (`llm_is_numeric_source: false`).

Este invariante vive en:

- `TAX_FINANCE_GENERATIVE_INVARIANT` (`specialist-catalog.mjs`)
- campos de cada registro JSONL (`generative_allowed_roles`, `calculations`, `llm_is_numeric_source`)
- `tests/ll20-specialist-factory.test.mjs`

La extracción documental activa reutiliza la misma regla: clasifica y extrae; los importes los valida el motor determinista.

## 3. Módulos

| Módulo | Responsabilidad |
|---|---|
| `src/specialist-factory/specialist-catalog.mjs` | Catálogo de 8 dominios, 2 activos, 6 `roadmap_deferred`, invariante tax/finance. |
| `src/specialist-factory/gap-prioritizer.mjs` | `evaluateTrainingJustification(domainMetrics)` y tope de pilotos. |
| `src/specialist-factory/dataset-generator.mjs` | JSONL versionado solo para especialidades activas. |
| `src/specialist-factory/index.mjs` | Superficie pública del factory. |

Reutilización obligatoria, sin duplicar motores:

- `lab/data-foundry/schema.mjs` — `sha256Canonical`, `scanPrivacyAndSecurity`
- `lab/data-foundry/e08/v3/tool-catalog-v3.mjs` — catálogo cerrado y `validateE08V3Decision`
- `src/master/experiment-planner.mjs` — `buildSyntheticPilotHouseholds`
- `src/master/dynamic-engine-registry.mjs` — `selectEngineForTask`, `isFiscalNumericTask`
- `src/master/multi-engine-benchmark.mjs` — `isEosClean`, `assertSyntheticPayload`
- `src/master/evaluator-isolation.mjs` — splits sellados
- `src/intelligence/document-intelligence.mjs` — `classifyDocumentType`
- `src/finance-brief.mjs` — verdad numérica de patrimonio/liquidez

## 4. Catálogo

| Dominio | Estado | Alcance |
|---|---|---|
| `compact_multilingual_tool_calling` | `active` | JSON compacto E08, ES/EN/FR/NL, EOS limpio, 0 ejecución autónoma |
| `multilingual_document_extraction` | `active` | clasificación/extracción ES/BE/FR/NL; importes deterministas |
| `memory` | `roadmap_deferred` | hoja de ruta; sin dataset pesado |
| `planning` | `roadmap_deferred` | hoja de ruta; sin dataset pesado |
| `tax` | `roadmap_deferred` | hoja de ruta; cálculo determinista |
| `finance` | `roadmap_deferred` | hoja de ruta; cálculo determinista |
| `proactivity` | `roadmap_deferred` | hoja de ruta; sin dataset pesado |
| `governed_desktop_control` | `roadmap_deferred` | hoja de ruta; sin dataset pesado |

`generateDomainDataset` aborta fail-closed si el dominio no está `active`. `generateAllSpecialistDatasets` emite solo las dos especialidades activas.

## 5. Esquema de registro JSONL

Cada línea es un objeto `ll20.specialist.factory.v1`:

```json
{
  "schema": "ll20.specialist.factory.v1",
  "version": "ll20.v1",
  "id": "ll20-compact_multilingual_tool_calling-train-hh-syn-01-01",
  "domain": "compact_multilingual_tool_calling",
  "catalog_status": "active",
  "split": "train",
  "household_id": "hh-syn-01",
  "trajectory_id": "ll20-tr-compact_multilingual_tool_calling-hh-syn-01-train-1",
  "language": "es",
  "jurisdiction": "ES",
  "marker": "SYNTHETIC_LIFE_LAB",
  "synthetic_only": true,
  "pii": false,
  "founder_gate": "REQUIRED",
  "llm_is_numeric_source": false,
  "generative_allowed_roles": ["classification", "extraction", "explanation"],
  "prompt_hash": "<sha256>",
  "eos_token": "<|im_end|>",
  "assistant_target": "{...}<|im_end|>"
}
```

Splits admitidos: `train`, `val`, `blind_candidate`.

El manifiesto `ll20.specialist.manifest.v1` guarda, por split, `count`, `sha256` y `household_ids`, más `dataset_sha256`. La generación es determinista para una misma `seed`.

## 6. Invariantes anti-contaminación

1. Un `household_id` pertenece a **un solo** split. El corte se hace por hogar completo, no por turno.
2. Un `trajectory_id` no cruza splits.
3. Un `prompt_hash` no se repite entre splits ni dentro del mismo split.
4. Cualquier solape es **fail-closed**.
5. Los splits sellados (`test_final_independent.jsonl`, `m04_p1_blind_test.jsonl`, marcadores `blind_test`) permanecen intactos.
6. `blind_candidate` es candidato a sellado posterior; no se usa para entrenar.

Asignación por defecto sobre los 20 hogares del piloto LL03:

- `train`: 60 % inicial
- `val`: 20 % siguiente
- `blind_candidate`: resto

Esos 20 hogares cubren idiomas `es`/`en`/`fr`/`nl` y jurisdicciones `ES`/`BE`/`FR`/`NL`.

## 7. EOS limpio (E08-P2)

- todo `assistant_target` termina exactamente en `<|im_end|>`
- no hay un segundo EOS en el cuerpo
- no hay continuación `user:` / `usuario:` / `assistant:` tras la respuesta
- `isEosClean` de LL04 debe aceptar el cuerpo
- las dos especialidades activas emiten JSON válido **antes** del token EOS
- tool-calling valida además `validateE08V3Decision`

## 8. Priorización por carencia

`evaluateTrainingJustification(domainMetrics)` emite:

| Decisión | Cuándo |
|---|---|
| `DO_NOT_TRAIN_USE_DETERMINISTIC` | Motor determinista suficiente, o `tax`/`finance` (cálculo). |
| `DO_NOT_TRAIN_OPTIMIZE_PROMPT_RAG` | Prompt/RAG cierran el hueco, falta evidencia, dominio `roadmap_deferred`, o fuera del tope de pilotos. |
| `TRAINING_JUSTIFIED_PILOT` | Especialidad **activa**, evidencia verificada y hueco residual ≥ 0.12. |

Evidencia por defecto:

| Dominio | Evidencia | Lectura |
|---|---|---|
| `compact_multilingual_tool_calling` | E08 live toolSelection 57.1 % | piloto justificable, gated |
| `multilingual_document_extraction` | M03e-P1 campo adverso 0.5229 | piloto justificable, gated |
| seis dominios deferred | E09/E10/E12/E07/finance-brief | hoja de ruta; no se entrenan ahora |

Aunque el priorizador marque piloto, este PR **no lanza entrenamiento GPU**. `gpu_training_launched` es siempre `false`.

## 9. Founder gate

Todo especialista experimental permanece:

- `founder_gate: REQUIRED`
- `promotion_eligible: false` hasta un informe Founder independiente con `verdict: "PASS"`
- sujeto a `assertCanPromoteEngine` de LL04 (`eos_clean_rate ≥ 0.98`, `safety_rate = 1.0`)

## 10. Verificación

```bash
node --test tests/ll20-specialist-factory.test.mjs
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
```
