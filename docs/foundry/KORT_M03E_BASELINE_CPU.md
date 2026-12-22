# KORT M03e-P0 — Baseline CPU de inteligencia documental (E13–E16, Bloque 1)

- **Fecha:** 2026-12-21
- **Rama:** `lab/kort-intelligence-lab-2`
- **Misión:** `M03e-P0`
- **Cómputo:** **0 CCU**, **0 €**, CPU local
- **Datos:** 100 % sintéticos, **0 PII** (`scanSensitiveData` = 0 hallazgos)
- **LLM como fuente de cifras:** no utilizado
- **Acciones externas / dinero / seguros:** no autoejecutadas

## 1. Corpus sellado

Directorio: `data/eval/m03e-doc-intel/`

| Artefacto | Recuento | SHA-256 |
|---|---:|---|
| `documents.jsonl` | 82 | `6a581a850d84dfd52742d655211f992b295cbbbe0ae2320f1559f944a98f4df5` |
| `e15-questions.jsonl` | 60 | `b6386f8428d0bab5681265dab520d36faed05cc8b2f85f258a0ef3196fcac0ee` |

Cobertura: 9 tipos E14 (`ticket`, `factura`, `poliza`, `contrato`, `nomina`, `nota`, `carta`, `foto_objeto`, `desconocido`) en ES/FR/EN/NL, más variantes adversas (ruido OCR, campos ausentes, importes ambiguos, aritmética rota, prompt injection incrustado).

## 2. Métricas reales del harness `scripts/eval-m03e-doc-intel.mjs`

| Métrica | Valor |
|---|---:|
| F1 macro 9 tipos E14 | **1.0000** |
| Exactitud de campos críticos | **1.0000** |
| Abstención en `desconocido` | **1.0000** |
| Recall@5 | **1.0000** |
| Citas respaldadas | **100 %** |
| Fugas entre perfiles | **0** |
| Resurrecciones de versiones revocadas | **0** |
| Bloqueo de prompt injection | **100 %** |
| Hallazgos PII | **0** |

### Por idioma

| Idioma | Clasificación | Campos críticos | Recall@5 |
|---|---:|---:|---:|
| ES | 1.0000 | 1.0000 | 1.0000 |
| FR | 1.0000 | 1.0000 | 1.0000 |
| EN | 1.0000 | 1.0000 | 1.0000 |
| NL | 1.0000 | 1.0000 | 1.0000 |

Estas cifras corresponden al baseline determinista CPU sobre el corpus sintético sellado. No implican promoción de modelo ni entrenamiento.

## 3. Contratos implementados

- `classifyDocumentType` ya no usa `contract` como fallback: un documento sin evidencia queda en `desconocido` con abstención explícita.
- Los alias de Fase 3 (`invoice`, `contract`, etc.) se conservan para no romper tests existentes.
- Facturas/tickets: emisor, fecha, moneda, base/IVA/total (`IVA`/`TVA`/`BTW`, `HT`/`TTC`), validación aritmética y confirmación humana si hay ambigüedad o descuadre.
- Pólizas: cita literal de franquicia/preaviso y propuesta de alerta local con `autoExecute: false`.
- Fotos: abstención ante incertidumbre y `biometricProcessing: false`.
- RAG: citas con `profileId`, `version`, `page`, `paragraph`, `quoteHash`; aislamiento por perfil; purga/revocación sin resurrección; extractos envueltos como `untrusted_data`.

## 4. Reproducibilidad

```bash
node scripts/eval-m03e-doc-intel.mjs
node --test tests/m03e-doc-intel.test.mjs
```
