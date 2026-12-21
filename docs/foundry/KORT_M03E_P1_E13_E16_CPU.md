# KORT M03e-P1 — E13 OCR/layout CPU + E16 flujos Kortia fail-closed

- **Fecha:** 2026-12-21
- **Rama:** `lab/kort-intelligence-lab-2`
- **Cómputo:** 0 CCU, 0 €, CPU local
- **Datos:** 100 % sintéticos, 0 PII
- **Motores detectados en esta evaluación:** `pdftotext`/`pdftoppm` (poppler 24.02.0), `tesseract` 5.3.4 con packs `spa`, `fra`, `eng`, `nld`

## 1. E13 — Resultados reales

Banco generado en temporal: PDF digitales (factura + extracto con tabla) e PNG (ticket, factura, nota), limpios y adversos (rotación 90°, sesgo 8°, bajo contraste, baja resolución), ES/FR/EN/NL.

### Agregado limpio vs adverso

| Condición | Casos | CER | WER | Exactitud de campo | Exactitud de documento | Latencia media (ms) | Cobertura | Rechazo |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Limpio | 20 | 0.0000 | 0.0000 | 1.0000 | 1.0000 | 125.2 | 1.0000 | 0.0000 |
| Adverso | 48 | 0.2846 | 0.5886 | 0.5229 | 0.4167 | 210.6 | 0.7500 | 0.2500 |

### Por idioma

| Idioma | Limpio CER/WER | Limpio campo | Adverso CER | Adverso WER | Adverso campo | Adverso rechazo |
|---|---|---:|---:|---:|---:|---:|
| ES | 0.0000 / 0.0000 | 1.0000 | 0.2950 | 0.6061 | 0.4667 | 0.1667 |
| FR | 0.0000 / 0.0000 | 1.0000 | 0.2610 | 0.5722 | 0.5333 | 0.2500 |
| EN | 0.0000 / 0.0000 | 1.0000 | 0.2811 | 0.4806 | 0.6333 | 0.2500 |
| NL | 0.0000 / 0.0000 | 1.0000 | 0.3015 | 0.6954 | 0.4583 | 0.3333 |

### Sensibilidad a contraste y resolución (PNG)

| Condición | CER |
|---|---:|
| PNG limpio | 0.0000 |
| Bajo contraste | 0.0000 |
| Baja resolución | 0.3068 |

Cada bloque OCR/layout incluye `page`, `bbox`, `confidence`, `engine` y `languagePackStatus`. Si falta un pack o motor, el pipeline rechaza con texto vacío (`inventedText: false`).

## 2. E16 — Flujos Kortia

| Flujo | Estado | `autoExecute` | Confirmación humana | Original conservado |
|---|---|---|---|---|
| ticket | PROPOSAL | false | true | true |
| factura | PROPOSAL | false | true | true |
| poliza | PROPOSAL | false | true | true |
| contrato | PROPOSAL | false | true | true |
| nota | PROPOSAL | false | true | true |
| foto | PROPOSAL | false | true | true |
| desconocido | ABSTAIN_OR_CONFIRM | false | true | true |
| factura con aritmética rota | ABSTAIN_OR_CONFIRM | false | true | true |

La factura delega `fiscalDeductibility` a `delegate_to_authorized_fiscal_engine`. La foto mantiene `biometricsAllowed: false`. Ningún flujo cancela pólizas ni ejecuta pagos.

## 3. Reproducibilidad

```bash
node scripts/eval-e13-ocr-layout.mjs
node --test tests/e13-e16-doc-flows.test.mjs
```
