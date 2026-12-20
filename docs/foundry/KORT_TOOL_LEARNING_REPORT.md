# Kort Tool Learning Report — Contratos Canónicos Kortia (`KORT_TOOL_LEARNING_REPORT.md`)

- **Fuente verificada en solo lectura:** `C:\Users\Alberto\dev\kortia-unified` (`integration/kortia-unified-v1` @ **`697a9d0`**, ref. WealthOs PR #154)
- **Archivos leídos:** `docs/integracion/kortia-data-foundry-contracts-v3.json` y `docs/integracion/KORTIA_FISCAL_COVERAGE_MATRIX.md`
- **Privacidad:** 0 código privado ni datos reales transferidos a Colab.

## 1. Los 8 contratos HTTP reales (`http://127.0.0.1:4319`)

| `toolId` | Ruta | Tipo | Motor | Invariantes clave |
|---|---|---|---|---|
| `kortia.position.current` | `POST /api/kort/position-current` | `query` | `computeCurrentFinancialPosition+computeCurrentCash` | `availableLiquidityEur !== netWorthEur`; `mortgageSingleCount=true`; `missing initialBalance -> incomplete=true` |
| `kortia.cashflow.monthly` | `POST /api/kort/cashflow-monthly` | `query` | `buildMonthlyFinancialTruth` | `internalTransfer=true` excluido; periodo inválido → HTTP 400 |
| `kortia.tax.annual_preview` | `POST /api/kort/tax-preview` | `compute` | `calculateDedicatedAnnualTaxPreview` | País/año no soportado → `coverageLevel=unsupported, result=null` (sin fallback ES); faltantes → `insufficient_data` |
| `kortia.creator.evaluate` | `POST /api/kort/creator-evaluate` | `compute` | `CreatorEconomyEngine+AutonomoQuotaService` | Separa bruto/neto/cobrado/IVA/RETA/disponible; sin FX → `missing_fx`; sin marginal IRPF → `null` |
| `kortia.scenario.cross_engine` | `POST /api/kort/scenario-simulate` | `simulate` | `crossEngineOrchestrator` | `commitToRealState=true` o `persist=true` → HTTP 403 `simulation_cannot_mutate_reality` |
| `kortia.events.poll` | `GET /api/kort/events` | `query` | `economicEventEngine` | `kortStateHint.realSignal=true`; sin scheduler paralelo |
| `kortia.document.ingest` | `POST /api/kort/document-propose` | `propose` | `parseEuropeanAmount+PromptInjectionGuard` | Siempre `untrusted_data`, `permissionsGranted=[]`, `persisted=null`, detecta inyección |
| `kortia.invoice.register` | `POST /api/kort/invoice-register` | `register` | `kortInvoiceImpactService+LivingProfileService` | Exige autoridad FOL previa; idempotente; importe distinto → HTTP 409 `invoice_conflict` |

## 2. Cobertura fiscal real verificada en `697a9d0` (actualiza el supuesto previo de V1)

- **ES 2025 (`es/irpf2025`):** `VERIFIED` **solo Madrid y Andalucía** (resto CCAA → `no_soportado`; **2026 bloqueado `UNSUPPORTED`**). RETA: `VERIFIED` 2025 y 2026.
- **BE 2025 (`be/ipp2025`):** `VERIFIED` v1 Bruselas CP 1000 / 4,9% (13 oráculos Tax-Calc).
- **FR 2025 (`fr/ir2025`):** `VERIFIED` v1 (12 casos oro).
- **NL 2025 (`nl/ib2025`):** `PARTIALLY_VERIFIED` Box 1 (13 casos oro).
- **PT / IT / DE:** `MISSING` / `NO_GO` (`unsupported`).
- **Implicación para Data Foundry V2 / E06:** los ejemplos sintéticos de `BE/FR/NL` en Dataset V2 deberán distinguir explícitamente **subconjunto 2025 soportado** frente a **región/ejercicio/impuesto no soportado** (nunca mezclar 2025 con 2024/2026 ni aplicar ES a otros países).

## 3. Acción de integración para `E06`
- **`E06` queda `UNBLOCKED` (listo como `QUEUED` tras `E05`)** usando únicamente los contratos sintéticos públicos y negativos de `kortia-data-foundry-contracts-v3.json`.
